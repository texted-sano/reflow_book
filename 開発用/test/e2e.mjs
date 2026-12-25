import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";
const [pdf, shots] = process.argv.slice(2).map((x) => path.resolve(x));
fs.mkdirSync(shots, { recursive: true });
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
ctx.setDefaultTimeout(6000);
const outside = [];
ctx.on("request", (r) => { if (!/^(file|blob|data|about):/.test(r.url())) outside.push(r.url()); });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
p.on("dialog", (d) => d.accept());
const step = async (name, fn) => { try { await fn(); console.log("OK ", name); } catch (e) { console.log("NG ", name, String(e.stack).match(/e2e\.mjs:\d+:\d+/)?.[0], String(e.message).split("\n").slice(0, 6).join(" / ")); process.exitCode = 1; } };
const app = (fn, arg) => p.evaluate(fn, arg);
const open = async (f) => { await p.setInputFiles("#file-input", f); };
const exportOne = async (split = "0") => {
  await p.click("#btn-export"); await p.selectOption("#export-split", split);
  const [d] = await Promise.all([p.waitForEvent("download"), p.click("#export-run")]);
  const f = path.join(shots, d.suggestedFilename()); await d.saveAs(f); await p.waitForSelector("#busy", { state: "hidden" }); return f;
};
await p.goto(new URL("../dist/index.html", import.meta.url).href);
await p.screenshot({ path: shots + "/0.png" });
await step("PDFを変換", async () => { await open(pdf); await p.waitForSelector("#view-edit:not([hidden])", { timeout: 60000 }); });
const target = await app(() => { const d = reflowApp.doc; const q = d.blocks.find((x) => x.type === "para" && !x.hidden && !x.box && x.text.length > 80); return { id: q.id, page: q.page, text: q.text }; });
await app((n) => reflowApp.editor.showPage(n), target.page);
await p.waitForTimeout(700);
await p.screenshot({ path: shots + "/1.png" });
const card = `.card[data-id="${target.id}"]`;
const pick = async (sel = card, w = p) => { if (!(await w.locator(`${sel}.on`).count())) await w.click(`${sel} .badge`); };
const textOf = () => app((id) => reflowApp.doc.blocks.find((x) => x.id === id).text, target.id);
const field = (w = p, name = "text") => w.locator(`${card} textarea[name=${name}]`);
const select = (from, to) => field().evaluate((n, [a, b]) => { n.focus(); n.setSelectionRange(a, b); }, [from, to]);
const seenText = (w = p) => w.locator(`${card} .shown[data-name=text]`).innerHTML();
const tool = (k, w = p) => w.click(/^(up|down|merge|box|box-edge|hide)$/.test(k) ? `.card.on .card-head [data-act=${k}]` : `#list-tools [data-act=${k}]`);
await step("文字を直す・元に戻す・やり直す", async () => {
  const all = p.locator("#block-list .card:not([data-hidden])");
  const size = () => all.evaluateAll((l) => l.map((n) => n.offsetHeight).join());
  const was = await size();
  for (let n = 0; n < Math.min(8, await all.count()); n++) { await all.nth(n).locator("textarea").first().click(); assert.equal(await size(), was, "大きさが変わった"); }
  assert.ok(await all.evaluateAll((l) => l.filter((n) => n.dataset.type !== "figure" && n.dataset.type !== "table").every((n) => n.querySelector("textarea").offsetHeight && n.querySelector(".shown").offsetHeight)));
  await p.locator(`${card} .shown`).click(); assert.ok(await app(() => document.activeElement.matches(".card.on textarea")));
  const blank = await p.locator("#page-pane").boundingBox(); await p.mouse.click(blank.x + 6, blank.y + blank.height - 30); assert.equal(await p.locator(".card.on").count(), 0, "紙面の余白");
  await pick(); const gap = await all.first().boundingBox(); await p.locator("#block-pane").click({ position: { x: 4, y: 4 } }); assert.equal(await p.locator(".card.on").count(), 0, "一覧の余白");
  await pick(); await p.locator(".topbar").click({ position: { x: 40, y: 24 } }); assert.equal(await p.locator(".card.on").count(), 0, "上の帯");
  await field().click(); await p.keyboard.press("Control+End"); await p.keyboard.type("**追記**です。"); assert.match(await seenText(), /<b>追記<\/b>です。$/);
  await p.keyboard.press("Control+z"); await p.keyboard.press("Control+y"); await field().blur();
  assert.equal(await textOf(), target.text + "**追記**です。");
  await p.click("#btn-undo"); assert.equal(await textOf(), target.text); assert.doesNotMatch(await seenText(), /追記/);
  await p.click("#btn-redo"); assert.match(await seenText(), /追記/);
});
await step("分ける・つなぐ", async () => {
  const n = await p.locator("#block-list .card:not([data-hidden])").count();
  await pick(); await select(20, 20);
  await tool("split");
  assert.equal(await p.locator("#block-list .card:not([data-hidden])").count(), n + 1);
  await pick(`${card} + .card`); await tool("merge");
  assert.equal(await p.locator("#block-list .card:not([data-hidden])").count(), n);
  assert.equal(await textOf(), target.text + "**追記**です。");
});
await step("順番・種類・隠す", async () => {
  const order = () => p.locator("#block-list .card:not([data-hidden])").evaluateAll((l) => l.map((x) => x.dataset.id));
  const a = await order(); const i = a.indexOf(target.id);
  const [go, back, to] = i ? ["up", "down", i - 1] : ["down", "up", 1];
  const spot = () => p.locator(`${card} .card-head [data-act=${go}]`).evaluate((n) => { const q = document.querySelector("#block-pane"); return [n.getBoundingClientRect().top, q.scrollTop > 0 && q.scrollTop < q.scrollHeight - q.clientHeight - 1]; });
  await p.keyboard.press("Escape"); await p.locator(`${card} .badge`).scrollIntoViewIfNeeded(); const from = await spot(); await p.click(`${card} .card-head [data-act=${go}]`); const now = await spot(); assert.ok(!from[1] || !now[1] || Math.abs(from[0] - now[0]) < 2, `ボタンの位置 ${from} ${now}`); let c = await order(); assert.equal(c.indexOf(target.id), to);
  await p.keyboard.press(back === "up" ? "Alt+ArrowUp" : "Alt+ArrowDown"); c = await order(); assert.deepEqual(c, a);
  if (i) {
  const hold = async () => { await p.waitForTimeout(350); await p.locator(`${card} .badge`).evaluate((n) => n.scrollIntoView({ block: "center" })); const h = await p.locator(`${card} .badge`).boundingBox(); await p.mouse.move(h.x + 8, h.y + 8); await p.mouse.down(); return h; };
  const above = await p.locator(`#block-list .card[data-id="${a[i - 1]}"]`).evaluate((n) => n.offsetHeight);
  let h = await hold(); await p.mouse.move(h.x + 8, h.y - 12, { steps: 2 }); await p.mouse.move(h.x + 8, h.y + 8 - above * 0.7, { steps: 4 });
  const mid = await app(() => ({ order: [...document.querySelectorAll("#block-list .card:not([data-hidden])")].map((n) => n.dataset.id), moving: document.querySelectorAll(".lifted").length, slides: document.getAnimations().length, nos: [...document.querySelectorAll("#block-list .card:not([data-hidden]) .badge")].map((n) => Number(n.textContent)) }));
  assert.equal(mid.order.indexOf(target.id), i - 1); assert.equal(mid.moving, 1); assert.ok(mid.slides > 0, "動きがない"); assert.deepEqual(mid.nos, mid.nos.map((_, n) => n + 1));
  await p.waitForTimeout(60); await p.screenshot({ path: shots + "/1d.png" });
  await p.keyboard.press("Escape"); assert.deepEqual(await order(), a); await p.mouse.up(); assert.deepEqual(await order(), a);
  await p.waitForTimeout(300); h = await hold(); await p.mouse.move(h.x + 8, h.y - 12, { steps: 2 }); await p.mouse.move(h.x + 8, h.y + 8 - above * 0.7, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(350);
  assert.equal(await app(() => document.querySelectorAll(".lifted, .sorting").length), 0); assert.equal(await app((id) => { const l = reflowApp.doc.blocks.filter((x) => x.page === reflowApp.editor.page && !x.hidden); return l.findIndex((x) => x.id === id); }, target.id), i - 1);
  c = await order(); assert.equal(c.indexOf(target.id), Math.max(0, i - 1)); await p.click("#btn-undo"); assert.deepEqual(await order(), a);
  }
  await pick(); await p.selectOption(`${card} select.kind`, "note"); assert.equal(await app((id) => reflowApp.doc.blocks.find((x) => x.id === id).type, target.id), "note");
  await p.click("#btn-undo");
  await pick(); await tool("hide"); assert.equal((await order()).length, a.length - 1); await p.click("#btn-undo");
});
await step("太字・ルビ・囲み記事・枠の表示", async () => {
  await pick(); const was = await textOf();
  const at = was.search(/(?<=^[^《]*(?:《[^》]*》[^《]*)*)(?<=[^《》｜*^])[ぁ-ん]{3}(?=[^《》｜*^])/); const word = was.slice(at, at + 3);
  await select(at, at + 3); await tool("bold"); assert.equal(await textOf(), `${was.slice(0, at)}**${word}**${was.slice(at + 3)}`); assert.ok((await seenText()).includes(`<b>${word}</b>`));
  await p.keyboard.press("Control+z"); assert.equal(await textOf(), was);
  await select(at, at + 3); await p.keyboard.press("Control+b"); assert.ok((await seenText()).includes(`<b>${word}</b>`)); await p.click("#btn-undo");
  await select(at, at + 3); await tool("ruby"); assert.ok((await textOf()).includes(`｜${word}《`)); assert.ok((await seenText()).includes(`<ruby>${word}<rt>`)); await p.click("#btn-undo"); assert.equal(await textOf(), was);
  await pick(); await tool("box"); assert.equal(await p.locator(`.box-group ${card}`).count(), 1); await tool("box"); assert.equal(await p.locator(`.box-group ${card}`).count(), 0); await p.click("#btn-undo"); await p.click("#btn-undo");
  await field().click(); assert.ok(await app(() => document.activeElement.matches(".card.on textarea"))); await p.keyboard.press("Escape"); assert.equal(await p.locator(".card.on").count(), 0);
  assert.ok(await p.isDisabled("#list-tools [data-act=bold]"));
  const seen = () => app(() => [...document.querySelectorAll(".region span")].filter((n) => n.getClientRects().length).length);
  assert.ok((await seen()) > 0); await p.uncheck("#show-marks"); assert.equal(await seen(), 0); await p.screenshot({ path: shots + "/1b.png" }); await p.check("#show-marks");
  await pick();
});
await step("並字を選んで太字にしても、ルビも種類も変わらない", async () => {
  const got = await app(() => { const T = (t, s) => { const i = t.indexOf(s); return Markup.toggleBold(t, i, i + s.length)?.text; }; return [T("｜大和《やまと》政権", "大和"), T("**大和**政権", "政権"), T("**大和政権**は", "政権"), T("王^1^は大", "王^1^は")]; });
  assert.deepEqual(got, ["**｜大和《やまと》**政権", "**大和政権**", "**大和**政権は", "**王**^1^**は**大"]);
  await pick(); const info = () => app(() => { const b = reflowApp.doc.blocks.find((x) => x.id === reflowApp.editor.selected); return [b.type, b.level, b.auto, b.style, Markup.plain(b.text)]; }); const was = await info(); await select(0, (await textOf()).length); await tool("bold"); assert.deepEqual(await info(), was); await p.click("#btn-undo");
});
await step("囲み記事を続けて並べる", async () => {
  const was = await app(() => reflowApp.doc);
  const ids = await app(() => { reflowApp.update({ blocks: reflowApp.doc.blocks.map((b) => ({ ...b, box: undefined })) }); return [...document.querySelectorAll("#block-list .card:not([data-hidden])")].slice(0, 4).map((n) => n.dataset.id); });
  const at = (i) => `.card[data-id="${ids[i]}"]`; const groups = () => p.locator(".box-group").evaluateAll((l) => l.map((g) => g.querySelectorAll(".card").length));
  for (let i = 0; i < 4; i++) { await pick(at(i)); await tool("box"); }
  assert.deepEqual(await groups(), [4]); assert.equal(await p.locator("[data-act=box-edge]").count(), 3);
  await pick(at(1)); await tool("box-edge"); assert.deepEqual(await groups(), [1, 3]); await p.click(`${at(3)} [data-act=box-edge]`); assert.deepEqual(await groups(), [1, 2, 1]);
  await p.screenshot({ path: shots + "/1x.png" });
  const n = await app(() => new DOMParser().parseFromString(reflowApp.exporter.build(reflowApp.doc, reflowApp.assets), "text/html").querySelectorAll("section.box").length); assert.equal(n, 3);
  await p.click(`${at(1)} [data-act=box-edge]`); assert.deepEqual(await groups(), [3, 1]); await p.click("#btn-undo"); assert.deepEqual(await groups(), [1, 2, 1]);
  await app((d) => reflowApp.update({ blocks: d.blocks }), was);
});
await step("ブロックの中で改行する", async () => {
  const was = await textOf();
  const at = was.search(/(?<=^[^《]*(?:《[^》]*》[^《]*)*)(?<=[^《》｜*^])[ぁ-ん]{3}(?=[^《》｜*^])/);
  await field().click(); await select(at, at); await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); assert.equal(await p.locator(`${card} .shown`).evaluate((n) => n.textContent.split("\n").length), 3);
  await p.keyboard.press("Backspace"); await p.locator(".topbar").click({ position: { x: 40, y: 24 } });
  const cut = `${was.slice(0, at)}\n${was.slice(at)}`; assert.equal(await textOf(), cut); assert.equal(await field().inputValue(), cut);
  const out = await app(([id, text]) => { const b = { id, type: "note", regions: [], page: 0 }; const of = (t, type = "para") => reflowApp.exporter.block({ ...b, type, text: t }, reflowApp.doc, new Map(), HtmlExporter.linkNotes([])); return [of(text), of("**団地**　集合\n住宅。", "note"), of("一行目\n**太\n字**")]; }, [target.id, cut]);
  assert.equal(out[0].split("</span><br><span class=\"s\">").length, 2); assert.match(out[1], /<p class="lead">.*<\/p><p>.*<br>.*<\/p>/); assert.equal(out[2].split("<br>").length, 3); assert.doesNotMatch(out[2], /\*/);
  assert.deepEqual(await app(() => [["｜大幅《おおはば》に", 3], ["^12^の", 2], ["**太字**の", 3], ["**太字**の", 1], ["あ**｜大《おお》字**の", 5], ["あい", 1]].map(([t, n]) => Markup.breakAt(t, n))), [9, 4, 3, 0, 9, 1]);
  await field().click(); await p.keyboard.press("Control+End"); await p.keyboard.press("Enter"); await field().blur(); assert.equal(await textOf(), cut);
  await p.check("#all-ruby"); assert.equal(await p.locator(`${card} .tokens p`).evaluate((n) => n.textContent.includes("\n")), true); await p.uncheck("#all-ruby");
});
await step("まとめて選んで動かす", async () => {
  const was = await app(() => reflowApp.doc); await app(() => reflowApp.update({ blocks: reflowApp.doc.blocks.map((b) => ({ ...b, box: undefined })) }));
  const order = () => p.locator("#block-list .card:not([data-hidden])").evaluateAll((l) => l.map((x) => x.dataset.id));
  const a = await order(); if (a.length < 5) return; const box = (i) => p.locator(`.card[data-id="${a[i]}"] .pick`); const picked = () => p.locator(".card.picked").evaluateAll((l) => l.map((x) => x.dataset.id));
  await p.keyboard.press("Escape"); await box(1).check(); assert.ok(await box(3).isDisabled()); assert.ok(await box(2).isEnabled()); await box(2).check(); assert.deepEqual(await picked(), [a[1], a[2]]);
  await p.locator(`.card[data-id="${a[3]}"] .badge`).click({ modifiers: ["Shift"] }); assert.deepEqual(await picked(), [a[1], a[2], a[3]]); assert.ok(await box(2).isDisabled()); await p.screenshot({ path: shots + "/1g.png" }); await box(3).uncheck();
  await p.click("#list-tools [data-act=group-down]"); assert.deepEqual((await order()).slice(0, 4), [a[0], a[3], a[1], a[2]]); assert.deepEqual(await picked(), [a[1], a[2]]);
  await p.click(`.card[data-id="${a[2]}"] [data-act=up]`); assert.deepEqual(await order(), a);
  await p.waitForTimeout(350); const g = p.locator(`.card[data-id="${a[1]}"] .badge`); await g.evaluate((n) => n.scrollIntoView({ block: "center" })); const h = await g.boundingBox(); const up = await p.locator(`.card[data-id="${a[0]}"]`).evaluate((n) => n.offsetHeight);
  await p.mouse.move(h.x + 8, h.y + 8); await p.mouse.down(); await p.mouse.move(h.x + 8, h.y - 12, { steps: 2 }); await p.mouse.move(h.x + 8, h.y + 8 - up * 0.8, { steps: 4 }); await p.waitForTimeout(80); await p.screenshot({ path: shots + "/1h.png" }); await p.mouse.up(); await p.waitForTimeout(400);
  assert.deepEqual((await order()).slice(0, 4), [a[1], a[2], a[0], a[3]]); assert.equal(await p.locator(".lift-group, .lifted").count(), 0); assert.deepEqual(await picked(), [a[1], a[2]]);
  await p.click("#list-tools [data-act=group-off]"); assert.deepEqual(await picked(), []); await box(1).check(); await p.locator(`.card[data-id="${a[4]}"] .badge`).click(); assert.deepEqual(await picked(), []); await p.click("#btn-undo"); assert.deepEqual(await order(), a);
  assert.deepEqual(await app(() => { const B = (id, box) => ({ id, box }); const f = (g, p, n, o) => Editor.boxesOf(g, p, n, o); return [f([B(1), B(2, "x")], B(3, "q"), B(4, "q"), []), f([B(1, "x"), B(2, "x")], B(3), B(4), []), f([B(1, "x"), B(2, "x")], B(3), B(4), [B(5, "x")]).map((v) => v ?? 0), f([B(1, "x"), B(2)], B(3, "x"), B(4), [B(3, "x")]).map((v) => v ?? 0)]; }), [["q", "q"], ["x", "x"], [0, 0], ["x", 0]]);
  await app((d) => reflowApp.update({ blocks: d.blocks }), was); await pick();
});
await step("キーボードで操作する", async () => {
  const was = await app(() => reflowApp.doc); await app(() => { const n = reflowApp.doc.blocks.map((b) => b.page); const most = [...new Set(n)].sort((a, b) => n.filter((x) => x === b).length - n.filter((x) => x === a).length)[0]; reflowApp.editor.showPage(most); });
  const key = (...k) => k.reduce((a, x) => a.then(() => p.keyboard.press(x)), Promise.resolve()); const same = () => app((d) => JSON.stringify(reflowApp.doc.blocks) === JSON.stringify(d.blocks), was);
  const got = () => app(() => [reflowApp.editor.selected, ...reflowApp.editor.picked]); const ids = () => app(() => reflowApp.editor.listView.order()); const a = await ids(); const list = p.locator("#block-list .card:not([data-hidden])");
  await list.nth(0).locator(".badge").click(); await key("ArrowDown"); assert.deepEqual(await got(), [a[1]]); await key("Shift+ArrowDown", "Shift+ArrowDown"); assert.deepEqual(await got(), [a[1], a[1], a[2], a[3]]); await key("Shift+ArrowUp"); assert.deepEqual(await got(), [a[1], a[1], a[2]]);
  await key("Alt+ArrowUp"); assert.deepEqual((await ids()).slice(0, 3), [a[1], a[2], a[0]]); await key("Control+z"); assert.ok(await same()); await key("Control+y"); assert.ok(!(await same())); await key("Control+z"); await key("Escape"); assert.deepEqual(await got(), [null]);
  await list.nth(1).locator(".pick").check(); await key("Shift+ArrowDown"); assert.deepEqual((await got()).slice(1), [a[1], a[2]]); await key("Delete"); assert.deepEqual((await ids()).slice(0, 2), [a[0], a[3]]); await key("Control+z"); assert.ok(await same());
  await key("Escape", "Control+a"); assert.deepEqual((await got()).slice(1), a); await key("Escape");
  const t = await app(() => reflowApp.editor.listView.order().find((id, i) => i && Editor.isText(reflowApp.doc.blocks.find((b) => b.id === id)))); const at = a.indexOf(t); const type = () => app((id) => { const b = reflowApp.doc.blocks.find((x) => x.id === id); return Editor.typeOf(b); }, t);
  await list.nth(at).locator(".badge").click(); await key("Alt+2"); assert.equal(await type(), "heading2"); await key("Alt+5"); assert.equal(await type(), "note"); await key("Control+z", "Control+z"); assert.ok(await same());
  await key("Alt+k"); assert.ok(!(await same())); await key("Control+z"); assert.ok(await same()); await key("Enter"); assert.ok(await app(() => document.activeElement.matches(".card.on textarea")));
  await key("Alt+Shift+ArrowUp"); assert.deepEqual((await got()).slice(1), [a[at - 1], t]); await key("Escape");
  await key("Control+s"); assert.ok(await p.isVisible("#export-dialog")); await key("Alt+1", "Delete"); assert.ok(await same()); await key("Escape"); await p.check("#body-only"); await key("Control+z"); assert.ok(!(await p.isChecked("#body-only")));
  await key("Control+p"); await p.waitForSelector("#preview-dialog[open]"); await p.waitForTimeout(900); await key("Escape"); assert.ok(!(await p.isVisible("#preview-dialog"))); assert.ok(await same());
  assert.equal(await p.locator(".region.like").count(), 0); await app((n) => reflowApp.editor.showPage(n), target.page); await pick();
});
await step("書式ごとにまとめて変える", async () => {
  const was = await app(() => reflowApp.doc); await p.keyboard.press("Escape"); await p.locator(`.region[data-id="${target.id}"]`).first().click({ position: { x: 30, y: 12 }, force: true });
  const id = await app(() => reflowApp.editor.selected); const n = Number((await p.textContent("#style-count")).match(/\d+/)[0]); console.log("    ", await p.textContent("#style-name"), n);
  assert.ok(n > 0); assert.ok(await p.isChecked("#style-loose")); await p.uncheck("#style-loose"); assert.ok(Number((await p.textContent("#style-count")).match(/\d+/)[0]) <= n); await p.check("#style-loose"); await p.screenshot({ path: shots + "/1s.png" });
  await p.click("#style-bar [data-to=heading2]"); const r = await app((id) => { const b = reflowApp.doc.blocks.find((x) => x.id === id); return [b.type, b.level, reflowApp.doc.blocks.filter((x) => !x.hidden && x.level === 2 && x.style && BookDoc.sameStyle(x.style, b.style, true)).length]; }, id); assert.deepEqual(r, ["heading", 2, n]);
  await p.click("#btn-undo"); assert.ok(await app((d) => JSON.stringify(reflowApp.doc.blocks) === JSON.stringify(d.blocks), was));
});
await step("書式の一覧", async () => {
  const was = await app(() => reflowApp.doc); await p.click("#btn-styles"); const rows = p.locator("#style-body tr"); const n = await rows.count(); assert.ok(n > 0); assert.equal(await p.locator("#style-body .most").count(), 1);
  const sum = async () => (await rows.locator("td.num").allTextContents()).reduce((a, x) => a + Number(x), 0); const all = await app(() => reflowApp.doc.blocks.filter((b) => !b.hidden && b.style && Editor.isText(b)).length); assert.equal(await sum(), all);
  assert.equal(await p.locator("#style-body .judge.auto").count(), n); await p.uncheck("#list-loose"); assert.ok((await rows.count()) >= n); assert.equal(await sum(), all); await p.check("#list-loose"); assert.ok(await app(() => document.querySelector("#style-loose").checked));
  const row = rows.nth(n - 1); const kinds = await app(() => reflowApp.styles.rows.at(-1).blocks.map((b) => [b.id, b.type, b.level])); await row.locator("select").selectOption("heading3"); assert.match(await row.locator(".judge").textContent(), /手動/); assert.equal(await row.locator("select").inputValue(), "heading3");
  assert.ok(await app((k) => k.every(([id]) => { const b = reflowApp.doc.blocks.find((x) => x.id === id); return b.type === "heading" && b.level === 3; }), kinds)); await p.screenshot({ path: shots + "/1t.png" });
  await row.locator("select").selectOption("auto"); assert.equal(await row.locator(".judge").textContent(), "自動判定"); assert.ok(await app((d) => JSON.stringify(reflowApp.doc.blocks) === JSON.stringify(d.blocks), was));
  await row.locator("button.link").click(); assert.ok(!(await p.isVisible("#style-dialog"))); assert.equal(await app(() => reflowApp.editor.selected), kinds[0][0]);
  await app((n) => reflowApp.editor.showPage(n), target.page); await pick();
});
await step("本文のみ", async () => {
  await p.check("#body-only"); const r = await app(() => { const d = new DOMParser().parseFromString(reflowApp.exporter.build(reflowApp.doc, reflowApp.assets), "text/html"); return [d.querySelectorAll("#book figure, #book .note, #book .box").length, [...d.querySelectorAll('#book a[href^="#"]')].filter((a) => !d.getElementById(a.getAttribute("href").slice(1))).length, d.querySelectorAll("#book p").length, d.querySelectorAll("#reflow-hidden").length, HtmlImporter.parse(d.documentElement.outerHTML).assets.size >= new Set(reflowApp.doc.blocks.map((b) => b.asset).filter(Boolean)).size, HtmlImporter.parse(d.documentElement.outerHTML).doc.bodyOnly]; });
  assert.deepEqual([r[0], r[1], r[2] > 0, r[4], r[5]], [0, 0, true, true, true], String(r)); assert.equal(await p.locator('#block-list .card:not([data-hidden]):is([data-type="note"], [data-type="figure"], [data-type="table"])').count(), 0); await p.screenshot({ path: shots + "/1b2.png" }); await p.uncheck("#body-only");
});
await step("総ルビ", async () => {
  const read = () => app(() => { const d = new DOMParser().parseFromString(reflowApp.exporter.build(reflowApp.doc, reflowApp.assets), "text/html"); d.querySelectorAll("#book rt, #book rp, #book .tag, #book sup").forEach((n) => n.remove()); const bare = []; const w = d.createTreeWalker(d.querySelector("#book"), 4); let all = 0; while (w.nextNode()) { const t = w.currentNode; const k = t.data.match(/[一-鿿]+/g) || []; all += k.length; if (!t.parentElement.closest("ruby")) bare.push(...k); } return [all, bare.length, [...new Set(bare)].slice(0, 20).join(" ")]; });
  const off = await read(); await p.check("#all-ruby"); const on = await read(); console.log("     ルビなし", off[1], "→", on[1], "/", on[0], on[2]); assert.ok(on[1] <= on[0] * 0.01 && off[1] > on[1]); await p.screenshot({ path: shots + "/1r.png" }); await p.uncheck("#all-ruby"); assert.deepEqual(await read(), off);
  assert.deepEqual(await app(() => { const D = { ...reflowApp.doc, blocks: [], words: {}, allRuby: true }; return ["食べ物に取り組み", "｜多《た》｜摩《ま》の町"].map((s) => reflowApp.exporter.inline(s, D).replace(/<rp>.<\/rp>/g, "").match(/<ruby>.*?<\/ruby>/g).map((x) => x.replace(/<rt>/, "/").replace(/<[^>]+>/g, "")).join(" ")); }), ["食/た 物/もの 取/と 組/く", "多/た 摩/ま 町/まち"]);
});
await step("「（昭和46）年」の年をねんと読み、本文へ戻るを出さない", async () => {
  assert.deepEqual(await app(() => { const blocks = [{ id: "a", type: "para", page: 0, regions: [], text: "1971（｜昭《しょう》｜和《わ》46）年に地頭^用語^が" }, { id: "b", type: "note", page: 0, regions: [], text: "**地頭**　荘園を管理した。" }]; const d = new DOMParser().parseFromString(reflowApp.exporter.build({ ...reflowApp.doc, words: {}, blocks }, new Map()), "text/html"); const w = [...d.querySelectorAll("#a .w")].find((n) => n.textContent === "年"); return [w.dataset.y, w.dataset.f, d.querySelectorAll(".back").length, /本文へ戻る<\//.test(d.querySelector("main").innerHTML), d.querySelectorAll("#b a.tag").length]; }), ["ねん", "1", 0, false, 1]);
});
await step("側注への案内の印にはルビを付けない", async () => {
  await p.check("#all-ruby"); assert.equal(await p.locator("#block-list sup rt").count(), 0); await p.uncheck("#all-ruby");
  assert.deepEqual(await app(() => { const blocks = [{ id: "a", type: "para", page: 0, regions: [], text: "地頭^用語^が置かれた。" }, { id: "b", type: "note", page: 0, regions: [], text: "**地頭**　荘園を管理した。" }]; const d = new DOMParser().parseFromString(reflowApp.exporter.build({ ...reflowApp.doc, words: {}, allRuby: true, blocks }, new Map()), "text/html"); return [d.querySelectorAll(".tag").length, d.querySelectorAll(".tag rt, sup rt").length, d.querySelectorAll("#a rt").length]; }), [2, 0, 2]);
});
await step("総ルビは表示どおりに読み上げる", async () => {
  const r = await app(() => { const D = { ...reflowApp.doc, blocks: [], words: {} }; const html = (s, allRuby) => { const d = document.createElement("div"); d.innerHTML = reflowApp.exporter.inline(s, { ...D, allRuby }); return [...d.querySelectorAll(".w")].map((n) => `${n.dataset.y}${n.dataset.f ? "*" : ""}`).join(" "); }; return [html("日本の首都", true), html("日本の首都", false), html("｜大和《やまと》の都市", false)]; });
  assert.deepEqual(r, ["にほん* しゅと*", "にほん しゅと", "やまと* とし"]);
});
await step("ルビの続きも読みを決め、総ルビでも大きさが変わらない", async () => {
  assert.deepEqual(await app(() => { const D = { ...reflowApp.doc, blocks: [], words: {} }; return ["｜東京《とうきょう》都の人口", "住宅不足"].map((s) => { const d = document.createElement("div"); d.innerHTML = reflowApp.exporter.inline(s, D); return [...d.querySelectorAll(".w")].map((n) => `${n.dataset.y}${n.dataset.f ? "*" : ""}`).join(" "); }); }), ["とうきょう* と* じんこう", "じゅうたくぶそく*"]);
  const was = await app(() => reflowApp.doc); await app(() => { const b = reflowApp.doc.blocks.find((x) => x.page === reflowApp.editor.page && reflowApp.editor.seen(x) && Editor.isText(x)); reflowApp.updateBlock(b.id, { text: "**見本**の｜東京《とうきょう》都^1^と住宅不足" }); });
  const sizes = (q) => app((q) => [...document.querySelectorAll("#block-list .card:not([data-hidden], [data-type=table])")].map((c) => { const out = []; const root = c.querySelector(q); if (!root) return ""; const w = document.createTreeWalker(root, 4); while (w.nextNode()) { const n = w.currentNode; if (n.parentElement.closest("rt")) continue; const s = getComputedStyle(n.parentElement); for (const ch of n.data) if (/\S/.test(ch)) out.push(ch + s.fontSize + s.fontWeight); } return out.join(" "); }), q);
  const off = await sizes(".shown"); await p.check("#all-ruby"); assert.deepEqual(await sizes(".tokens"), off); await p.uncheck("#all-ruby");
  await p.click("#btn-words"); await p.fill("#word-new", "住宅不足"); await p.fill("#word-new-reading", "ジュウタクフソク"); await p.click("#word-add button"); assert.match(await p.textContent("#word-new-note"), /じゅうたくふそく.*か所/); assert.equal(await p.locator("#word-body .word", { hasText: "住宅不足" }).count(), 1); await p.click("#word-dialog [data-close]");
  await app((d) => reflowApp.update({ blocks: d.blocks, words: d.words }), was);
  assert.deepEqual(await app(() => [...document.querySelector("#block-list .card:not([data-hidden]) .card-head").querySelectorAll("[data-act], .grip")].map((n) => n.dataset.act || "grip").filter((x) => x !== "box-edge")), ["box", "merge", "hide", "up", "down", "grip"]); await pick();
});
await step("図に重なった文字を入れる・外す", async () => {
  const id = await app(() => { const b = reflowApp.doc.blocks.find((x) => x.type === "figure" && !x.hidden); if (b) reflowApp.editor.showPage(b.page); return b?.id; }); if (!id) return;
  const src = () => app((id) => reflowApp.assets.get(reflowApp.doc.blocks.find((x) => x.id === id).asset).url.length, id); const bare = await src(); await p.locator(`.card[data-id="${id}"] .badge`).click();
  await p.click("#list-tools [data-act=whole]"); await p.waitForFunction((id) => reflowApp.doc.blocks.find((x) => x.id === id).whole, id); assert.equal(await p.textContent("#list-tools [data-act=whole]"), "画像だけにする"); await p.click("#list-tools [data-act=whole]"); await p.waitForFunction((id) => !reflowApp.doc.blocks.find((x) => x.id === id).whole, id); assert.equal(await src(), bare);
  await app((n) => reflowApp.editor.showPage(n), target.page); await pick();
});
await step("狭い画面でもボタンがはみ出さない", async () => {
  for (const w of [1366, 1200, 1024, 920, 800]) { await p.setViewportSize({ width: w, height: 800 }); await p.waitForTimeout(120); const over = await app(() => [...document.querySelectorAll(".topbar button, .area-bar button, #list-tools button, .card-head button, #zoom button, #style-bar button, .area-bar label")].filter((n) => n.getClientRects().length && (n.getBoundingClientRect().right > innerWidth + 1 || n.getBoundingClientRect().right > n.closest(".pane, .topbar").getBoundingClientRect().right + 1)).map((n) => n.id || n.textContent)); assert.deepEqual(over, [], String(w)); }
  await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(400);
});
await step("図を足す", async () => {
  await p.click("#btn-add-figure");
  const r = await p.locator("#page-layer").boundingBox();
  await p.mouse.move(r.x + 50, r.y + 60); await p.mouse.down(); await p.mouse.move(r.x + 250, r.y + 200, { steps: 5 }); await p.mouse.up();
  await p.waitForSelector(".card.on .thumb"); await p.locator(".card.on textarea[name=alt]").fill("ためしの図"); await p.locator(".card.on textarea[name=alt]").blur(); assert.equal(await app(() => reflowApp.editor.block.alt), "ためしの図");
});
await step("読みを直す（ここだけ・すべて）", async () => {
  await p.check("#all-ruby"); await pick();
  const tok = p.locator(`${card} .token`).first();
  const word = await tok.getAttribute("data-s");
  await tok.click(); await p.fill("#token-reading", "てすとよみ"); await p.click("#token-form [value=one]");
  assert.equal(await p.locator(`${card} .token`).first().getAttribute("data-r"), "てすとよみ");
  assert.match(await textOf(), /《=?てすとよみ》/);
  await p.click("#btn-undo");
  await p.locator(`${card} .token`).first().click(); await p.fill("#token-reading", "すべてよみ"); await p.click("#token-form [value=all]");
  assert.equal(await app((w) => reflowApp.doc.words[w], word), "すべてよみ"); await p.click("#btn-undo");
  await p.screenshot({ path: shots + "/2.png" }); await p.uncheck("#all-ruby");
});
await step("区切り線・拡大縮小", async () => {
  const width = async (q) => Math.round((await p.locator(q).boundingBox()).width);
  const w = () => width("#page-view");
  const drag = async (sel, dx) => { const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 4 }); await p.mouse.up(); };
  const a = await w(); await drag("#main-splitter", 150); assert.ok(Math.abs(await w() - a - 150) < 4); await p.dblclick("#main-splitter"); assert.ok(Math.abs(await w() - a) < 4);
  await p.click("#fit-whole"); await p.waitForTimeout(500);
  const mid = await p.evaluate(() => { const a = document.querySelector("#page-pane").getBoundingClientRect(); const b = document.querySelector("#page-pane .page-frame").getBoundingClientRect(); return [Math.abs(b.top + b.bottom - a.top - a.bottom), b.top >= a.top && b.bottom <= a.bottom && b.left >= a.left && b.right <= a.right]; }); assert.ok(mid[0] <= 3 && mid[1], `中央から ${mid}`);
  const base = await width(".page-frame");
  await p.click("#zoom-in"); assert.equal(await p.textContent("#zoom-value"), "125%"); assert.ok(Math.abs(await width(".page-frame") - base * 1.25) < 4);
  await p.locator("#zoom-range").fill("300"); assert.equal(await p.textContent("#zoom-value"), "300%"); await p.waitForTimeout(900);
  const view = await p.evaluate(() => { const q = document.querySelector("#page-pane"); const f = q.querySelector(".page-frame"); return [f.offsetWidth, q.querySelector("canvas").width, (q.scrollTop + q.clientHeight / 2 - f.offsetTop + q.offsetTop) / f.offsetHeight]; });
  assert.ok(Math.abs(view[0] - base * 3) < 6 && Math.abs(view[1] - view[0]) < 4 && Math.abs(view[2] - 0.5) < 0.03, String(view));
  await p.screenshot({ path: shots + "/2z.png" });
  await p.click("#zoom-out"); assert.equal(await p.textContent("#zoom-value"), "275%");
  await p.click("#fit-whole"); assert.equal(await p.textContent("#zoom-value"), "100%"); assert.ok(Math.abs(await width(".page-frame") - base) < 3);
});
await step("別ウィンドウ", async () => {
  const pop = async (k) => { const [w] = await Promise.all([p.waitForEvent("popup"), p.click(`#pop-${k}`)]); w.on("pageerror", (e) => console.log("ERR", e.message)); return w; };
  const page = await pop("page"); await page.setViewportSize({ width: 900, height: 1000 }); await page.waitForTimeout(900);
  assert.equal(await p.locator("#pane-page").count(), 0); assert.ok((await p.locator("#pane-list").boundingBox()).width > 1400);
  await p.screenshot({ path: shots + "/2p.png" }); await page.screenshot({ path: shots + "/2w.png" });
  await page.click("#zoom-in"); assert.equal(await page.textContent("#zoom-value"), "125%"); await page.click("#fit-whole");
  await pick(); assert.equal(await page.locator(`.region.on[data-id="${target.id}"]`).count() > 0, true);
  await p.locator("#block-list .card:not([data-hidden]) .card-head").last().click(); const spot = await page.locator(`.region[data-id="${target.id}"]`).first().boundingBox(); await page.mouse.click(spot.x + spot.width * 0.8, spot.y + spot.height * 0.6);
  assert.equal(await p.locator(`${card}.on`).count(), 1);
  const list = await pop("list"); await list.waitForTimeout(500);
  const ta = field(list); const was = await textOf();
  await pick(card, list); await ta.click(); await list.keyboard.press("Control+End"); await list.keyboard.type("別窓"); await ta.blur(); assert.ok((await app((id) => reflowApp.doc.blocks.find((x) => x.id === id).text, target.id)).endsWith("別窓"));
  await list.locator(`${card} .badge`).click(); await list.keyboard.press("Control+z"); assert.equal(await textOf(), was);
  await list.check("#all-ruby"); await list.locator(`${card} .token`).first().click(); assert.ok(await list.isVisible("#token-dialog")); await list.click("#token-dialog [data-close]"); await list.uncheck("#all-ruby");
  await list.screenshot({ path: shots + "/2l.png" }); await p.screenshot({ path: shots + "/2n.png" });
  await list.selectOption("#list-select", { index: 0 }); await app((n) => reflowApp.editor.showPage(n), target.page);
  await list.click("#pop-list").catch((e) => { if (!list.isClosed()) throw e; }); assert.ok(await p.isVisible("#pane-list"));
  await page.close({ runBeforeUnload: false }); await p.waitForSelector("#page-pane"); await p.waitForTimeout(500);
  assert.deepEqual(await p.evaluate(() => [...document.querySelector("#view-edit").children].map((n) => n.id)), ["away", "pane-page", "main-splitter", "pane-list"]);
  assert.equal(await p.evaluate(() => !!document.querySelector("#token-dialog") && !!document.querySelector("#file-input") && document.querySelector("#away").hidden), true);
});
await step("小見出しと文章を分ける", async () => {
  const r = await app(() => [PageFlow.spaceLead("**4｜多《た》｜摩《ま》ニュータウン**｜東《とう》京都", { items: [{ s: "4", badge: true }], text: "4" }), PageFlow.spaceLead("**寄生地主**が増えた", { items: [], text: "寄" }), PageFlow.spaceLead("**日清戦争**（1894年）", { items: [], text: "日" }), reflowApp.exporter.block({ id: "k0", type: "note", text: "**団地**　集合住宅。", regions: [], page: 0 }, reflowApp.doc, new Map(), HtmlExporter.linkNotes([])).match(/<p/g).length]);
  assert.deepEqual(r, ["**4　｜多《た》｜摩《ま》ニュータウン**　｜東《とう》京都", "**寄生地主**が増えた", "**日清戦争**（1894年）", 2]);
});
await step("番号と用語の印をそろえる", async () => {
  const r = await app(() => {
    const X = reflowApp.exporter, D = reflowApp.doc;
    const mk = (id, type, text, more) => ({ id, type, page: 0, regions: [{ p: 0 }], text, ...more });
    const list = [mk("t1", "para", "中流意識が^用語^生まれ、団地^用語^や町^4^ができた。"), mk("t2", "note", "**用語解説**"), mk("t3", "note", "**中流意識**　説明。"), mk("t4", "figure", "", { caption: "**4　多摩ニュータウン**　東京都。" }), mk("t5", "note", "**団地**　住宅。"), mk("t6", "figure", "", { caption: "^7^**ほかの図**" }), mk("t7", "note", "^4^のような図を見よう。")];
    const html = reflowApp.exporter.body({ ...D, blocks: list }, new Map());
    const d = new DOMParser().parseFromString(html, "text/html");
    const c = (n) => n && n.textContent;
    return [[...d.querySelectorAll("a.ref")].map((a) => `${c(a)}>${a.getAttribute("href")}`), [...d.querySelectorAll(".note:not(#t7), figcaption")].map((n) => `${c(n.querySelector(".tag"))}/${[...n.querySelectorAll("b")].map(c).join("")}`), d.querySelectorAll(".tag.plain").length, c(d.body).includes("用語解説"), !!d.querySelector("#t7 .tag"), [...d.querySelectorAll('a[href^="#"]')].every((a) => d.getElementById(a.getAttribute("href").slice(1))), D.blocks.filter((x) => !x.hidden).flatMap((x) => [x.text, x.caption]).filter((s) => s && Markup.plain(s).trim() && !X.inline(s, D)).length, X.inline("^4^2020年", D).includes("2020"), D.blocks.filter((x) => !x.hidden).flatMap((x) => [x.text, x.caption]).filter((s) => s && /\^/.test(Markup.plain(s))), Markup.parse("自治領^→p. 190^である").map((x) => x.t + (x.sup ? "*" : ""))];
  });
  assert.deepEqual(r, [["用語>#t3", "用語>#t5", "4>#t4"], ["用語/中流意識", "4/多摩ニュータウン", "用語/団地", "7/ほかの図"], 1, false, false, true, 0, true, [], ["自治領", "→p. 190*", "である"]]);
});
await step("読みの一覧", async () => { await p.click("#btn-words"); await p.waitForSelector("#word-body tr"); await p.screenshot({ path: shots + "/3.png" }); await p.selectOption("#word-filter", "all"); await p.click("#word-dialog [data-close]"); });
let out;
let before;
await step("書き出す", async () => { before = await app(() => reflowApp.doc); out = await exportOne(); const html = fs.readFileSync(out, "utf8"); assert.ok(!/morph-dict|pdfjs/.test(html)); const bare = html.replace(/src="data:[^"]*"/g, "").length; console.log("     書き出し", Math.round(html.length / 1024), "KB 図をのぞくと", Math.round(bare / 1024), "KB"); assert.ok(bare < 1024 * 1024); });
await step("プレビュー", async () => { await p.click("#btn-preview"); await p.waitForTimeout(1500); await p.screenshot({ path: shots + "/4.png" });
  const f = p.frameLocator("#preview-frame");
  const gap = () => f.locator("#book").evaluate((b) => [b.getBoundingClientRect().left, (document.documentElement.classList.contains("side-off") ? innerWidth : document.querySelector("#side").getBoundingClientRect().left) - b.getBoundingClientRect().right].map(Math.round));
  assert.equal(await p.getAttribute("#preview-width [data-width=full]", "aria-pressed"), "true");
  assert.ok((await p.locator("#preview-frame").boundingBox()).width >= 1439);
  for (const k of ["full", "tablet", "phone"]) { await p.click(`#preview-width [data-width=${k}]`); await p.waitForTimeout(200); assert.ok((await gap()).every((n) => Math.abs(n) <= 16), `${k} ${await gap()}`); await p.screenshot({ path: `${shots}/4${k}.png` }); }
  await p.click("#preview-width [data-width=full]"); for (let i = 0; i < 3; i++) await f.locator("#v-small").click({ force: true }).catch(() => {});
  assert.ok((await gap()).every((n) => Math.abs(n) <= 16)); for (let i = 0; i < 3; i++) if (await f.locator("#v-large").isVisible()) await f.locator("#v-large").click();
  await p.click("#preview-close"); assert.equal(await p.isVisible("#preview-dialog"), false); });
await step("プレビューの目次と、紙面と並べる表示", async () => {
  await p.click("#btn-preview"); await p.waitForTimeout(1200);
  const inner = () => p.frames().find((x) => x.parentFrame() === p.mainFrame() && x.url() === "about:srcdoc");
  for (const q of ["#toc-list a", "#book a.ref"]) {
    const a = inner().locator(q).last(); if (!(await a.count())) continue;
    const id = (await a.getAttribute("href")).slice(1); await a.evaluate((n) => n.click()); await p.waitForTimeout(300);
    assert.ok(inner(), "移動した"); assert.ok(await inner().locator("#" + id).evaluate((n) => { const r = n.getBoundingClientRect(); return r.top < innerHeight && r.bottom > -1; }), q);
  }
  await p.click("#preview-side [data-side=on]"); await p.waitForTimeout(600);
  const box = async (q) => p.locator(q).boundingBox();
  const [l, r] = [await box("#preview-page #pane-page"), await box("#preview-frame")];
  assert.ok(l.width > 500 && r.x >= l.x + l.width, JSON.stringify([l, r]));
  const fit = await app(() => { const h = document.querySelector("#preview-page #pane-page"); const s = [...h.querySelectorAll("*")].filter((n) => /auto|scroll/.test(getComputedStyle(n).overflowY)); return s.map((n) => [n.id, n.scrollHeight - n.clientHeight, n.scrollWidth - n.clientWidth]); });
  assert.ok(fit.length && fit.every((x) => x[1] <= 1 && x[2] <= 1), JSON.stringify(fit));
  await p.screenshot({ path: shots + "/4side.png" });
  const pages = await app(() => Math.max(...reflowApp.doc.blocks.map((x) => x.page)) + 1);
  if (pages > 1) {
    await inner().evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(900);
    const last = await app(() => reflowApp.editor.page); assert.ok(last > 0, "紙面が追わない " + last);
    await app(() => { reflowApp.editor.showPage(0); reflowApp.output.followPage(0); }); await p.waitForTimeout(700);
    assert.equal(await app(() => reflowApp.editor.page), 0); assert.ok((await inner().evaluate(() => scrollY)) < 900);
  }
  await p.click("#preview-close"); assert.ok(await p.isVisible("#main-splitter")); assert.equal(await p.locator("#preview-page #pane-page").count(), 0);
  await p.click("#btn-preview"); await p.waitForTimeout(800); assert.equal(await p.locator("#preview-page #pane-page").count(), 1);
  await p.click("#preview-side [data-side=off]"); assert.ok((await p.locator("#preview-frame").boundingBox()).width >= 1439); await p.click("#preview-close");
  assert.deepEqual(await app(() => [scrollY, reflowApp.editor.layout.state.side]), [0, false]);
});
await step("取り消しボタンと、確かめたい所への移動", async () => {
  const was = await app(() => reflowApp.doc); await app(() => reflowApp.editor.showPage(0)); await p.keyboard.press("Escape");
  const note = p.locator("#notice button", { hasText: "元に戻す" }); const same = () => app((d) => JSON.stringify(reflowApp.doc.blocks) === JSON.stringify(d.blocks), was);
  await p.locator("#block-list .card:not([data-hidden]) [data-act=hide]").first().click(); assert.ok(!(await same())); await note.click(); assert.ok(await same());
  await p.click("#btn-styles"); await p.locator("#style-body select").first().selectOption("note"); assert.ok(!(await same())); await note.click(); assert.ok(await same()); await p.click("#style-dialog [data-close]");
  await p.click("#btn-export"); assert.equal(await p.textContent("#export-count"), "HTMLを1個書き出します。"); const words = p.locator("#export-checks button", { hasText: "読みの一覧" });
  if (await words.count()) { const n = (await p.locator("#export-checks li", { hasText: "読みに注意" }).textContent()).match(/\d+/)[0]; await words.click(); assert.match(await p.textContent("#word-count"), new RegExp(`読みに注意 ${n}種類`)); await p.click("#word-dialog [data-close]"); await p.click("#btn-export"); }
  const figs = p.locator("#export-checks button", { hasText: "最初の図" });
  if (await figs.count()) { await figs.click(); assert.ok(await app(() => { const b = reflowApp.editor.block; return b.type === "figure" && !b.alt && b.page === reflowApp.editor.page; })); } else await p.click("#export-dialog [data-close]");
  const inner = () => p.frames().find((x) => x.parentFrame() === p.mainFrame() && x.url() === "about:srcdoc");
  const picked = await app(() => { const l = reflowApp.doc.blocks.filter((b) => reflowApp.editor.seen(b) && b.type === "para"); const b = l[Math.floor(l.length / 2)]; reflowApp.editor.showPage(b.page); reflowApp.editor.select(b.id, "page"); return b.id; });
  await p.click("#btn-preview"); await p.waitForTimeout(900); assert.equal(await inner().evaluate(() => document.querySelector("#side").scrollTop), 0); await p.click("#preview-close"); assert.equal(await app(() => reflowApp.editor.selected), picked);
  await p.click("#btn-preview"); await p.waitForTimeout(900); const first = await app(() => reflowApp.doc.blocks.find((b) => reflowApp.editor.seen(b)).id); if (first !== picked) { await inner().evaluate(() => scrollTo(0, 0)); await p.click("#preview-close"); assert.equal(await app(() => reflowApp.editor.selected), first); assert.equal(await app(() => reflowApp.editor.page), was.blocks.find((b) => b.id === first).page); } else await p.click("#preview-close");
});
await step("読み込み直しても内容が同じ", async () => {
  await open(out); await p.waitForFunction(() => reflowApp.pdfData === null && !reflowApp.activity.busy);
  const after = await app(() => reflowApp.doc);
  const strip = (d) => JSON.parse(JSON.stringify({ ...d, seq: 0 }));
  assert.deepEqual(strip(after), strip(before));
  const again = await exportOne(); const cut = (f) => fs.readFileSync(f, "utf8").replace(/"saved":"[^"]+"/, "");
  assert.equal(cut(again).replace(/"seq":\d+/, ""), cut(out).replace(/"seq":\d+/, ""));
});
await step("元のPDFをつなぎ直す", async () => { await open(pdf); await p.waitForFunction(() => !!reflowApp.pdfData); assert.equal(await app(() => reflowApp.doc.blocks.length), before.blocks.length); });
await step("自動保存から再開", async () => { await p.waitForTimeout(1800); await p.reload(); await p.waitForSelector("#resume-list button"); await p.locator("#resume-list button").first().click(); await p.waitForSelector("#view-edit:not([hidden])"); await p.waitForFunction(() => !!reflowApp.pdfData); assert.equal(await app(() => reflowApp.doc.blocks.length), before.blocks.length); });
const v = await ctx.newPage();
v.on("pageerror", (e) => errors.push("viewer " + e.message));
v.on("console", (m) => { if (m.type() === "error") errors.push("viewer " + m.text()); });
await v.addInitScript(() => {
  window.spoken = [];
  const synth = { speak(u) { window.spoken.push(u.text); window.said = u; if (window.spoken.length < 5) setTimeout(() => u.onend?.({}), 5); else if (window.slow) setTimeout(() => u.onstart?.({}), 5); }, cancel() {}, getVoices: () => [{ lang: "ja-JP", name: "t", localService: true }] };
  Object.defineProperty(window, "speechSynthesis", { value: synth });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
});
await v.setViewportSize({ width: 390, height: 844 });
await v.goto(pathToFileURL(out).href);
const wide = () => v.evaluate(() => document.documentElement.scrollWidth - innerWidth);
await step("出力：スマホ幅で横にはみ出さない", async () => { assert.ok((await wide()) <= 0, `はみ出し ${await wide()}`); await v.screenshot({ path: shots + "/v1.png" }); await v.click("#v-side-open"); });
await step("出力：文字を大きくすると折り返す", async () => { for (let i = 0; i < 12; i++) if (await v.isEnabled("#v-large")) await v.click("#v-large"); assert.equal(await v.textContent("#size-now"), "400%"); assert.ok((await wide()) <= 0, `はみ出し ${await wide()}`); await v.screenshot({ path: shots + "/v2.png" }); for (let i = 0; i < 8; i++) await v.click("#v-small"); });
await step("出力：配色の切り替え", async () => { const seen = new Set();
  for (const n of await v.locator("#v-themes button").all()) { await n.click(); seen.add(await v.evaluate(() => { const c = (q, k) => { const x = document.querySelector(q); return x ? getComputedStyle(x)[k] : ""; }; return [c("body", "backgroundColor"), c("body", "color"), c("#book a.ref", "backgroundColor")].join(); })); assert.equal(await v.locator("#v-themes [aria-checked=true]").count(), 1); }
  assert.equal(seen.size, 7); await v.click("[data-theme=black]"); assert.equal(await v.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(0, 0, 0)"); assert.ok(await v.isVisible("#v-invfig-box")); await v.screenshot({ path: shots + "/v3.png" }); await v.click("[data-theme=white]"); assert.ok(!(await v.isVisible("#v-invfig-box"))); });
await step("出力：わかちがきで漢字と句読点が残らない", async () => {
  const orig = await v.evaluate(() => document.querySelector("#book").innerHTML);
  await v.selectOption("#v-kana", "kana");
  const left = await v.evaluate(() => [...new Set(document.querySelector("#book").innerText.match(/[一-鿿々]+|[、。]/g) || [])]);
  assert.deepEqual(left, []);
  await v.selectOption("#v-kana", "words"); await v.evaluate(() => scrollTo(0, 0)); await v.screenshot({ path: shots + "/v4.png" });
  await v.selectOption("#v-kana", ""); assert.equal(await v.evaluate(() => document.querySelector("#book").innerHTML), orig);
});
await step("出力：読み上げ", async () => { await v.evaluate(() => { scrollTo(0, 0); window.slow = true; window.saved = document.querySelector("#book").innerHTML; }); await v.click("#v-read"); await v.waitForFunction(() => window.spoken.length >= 5);
  const sung = () => v.evaluate(() => [...document.querySelectorAll(".now .sung")].filter((n) => !n.closest("rt")).map((n) => n.textContent).join("").length);
  await v.waitForFunction(() => document.querySelector(".now .sung")?.textContent); const n1 = await sung(); const all = await v.evaluate(() => document.querySelector(".now").textContent.length); assert.ok(n1 > 0 && n1 < all, `${n1}/${all}`); await v.waitForTimeout(500); assert.ok((await sung()) > n1); assert.ok(await v.isVisible(".now")); const band = await v.evaluate(() => { const c = getComputedStyle(document.querySelector(".now .sung")); return [c.backgroundColor, c.color, getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]; }); assert.ok(band[0] !== band[2] && band[1] !== band[3], String(band)); await v.screenshot({ path: shots + "/v5.png" }); await v.click("#v-stop"); await v.click("#v-side-open"); assert.equal(await v.locator(".now, .sung").count(), 0); assert.ok(await v.evaluate(() => document.querySelector("#book").innerHTML.replaceAll(' class=""', "") === window.saved.replaceAll(' class=""', ""))); console.log("    ", (await v.evaluate(() => window.spoken)).join(" / ").slice(0, 200)); });
await step("出力：選んだ所から読み上げる", async () => {
  const at = await v.evaluate(() => { const l = [...document.querySelectorAll("#book > p")].filter((n) => /[ぁ-ん]/.test(n.textContent)); const n = l[Math.min(2, l.length - 1)]; window.spoken = []; window.goal = n; n.scrollIntoView({ block: "center" }); return n.id; });
  if (await v.isVisible("#v-side-close")) await v.click("#v-side-close");
  const at0 = v.locator(`#${at}`); await at0.click({ position: { x: 4, y: 6 } }); assert.ok(await at0.evaluate((n) => n.classList.contains("picked"))); assert.ok(await v.isVisible("#v-from")); await v.screenshot({ path: shots + "/v7.png" });
  await v.keyboard.press("Escape"); assert.ok(!(await v.isVisible("#v-from"))); await at0.click({ position: { x: 4, y: 6 } }); await v.click("#v-unpick"); assert.equal(await v.locator(".picked").count(), 0);
  await at0.click({ position: { x: 4, y: 6 } }); await v.click("#v-from"); assert.ok(await at0.evaluate((n) => n.contains(document.querySelector(".now")) || !!(n.compareDocumentPosition(document.querySelector(".now")) & 4)));
  await v.waitForFunction(() => window.spoken.length >= 5); const head = await v.evaluate(() => [...window.goal.querySelectorAll(".s")][0].textContent.slice(0, 1)); assert.ok((await v.evaluate(() => window.spoken[0])).length && head); await v.click("#v-stop"); await v.click("#v-side-open");
});
await step("出力：短い文も最後の文字まで色が付く", async () => {
  const r = await v.evaluate(async () => {
    const out = []; const say = window.speechSynthesis.speak; const list = [...document.querySelectorAll("#book h2, #book h3, #book > p")]; const n = list.at(-1); const old = n.innerHTML; const rest = []; for (let x = n.nextSibling; x; x = x.nextSibling) rest.push(x); rest.forEach((x) => x.remove());
    for (const ms of [30, 700]) { n.innerHTML = '<span class="s"><span class="w" data-y="さっぽろ"><ruby>札幌<rt>さっぽろ</rt></ruby></span></span>'; n.classList.add("picked"); window.speechSynthesis.speak = (u) => { setTimeout(() => u.onstart({}), 5); setTimeout(() => { u.onend({}); out.push([...n.querySelectorAll(".sung")].map((x) => x.textContent).join("/")); }, 5 + ms); };
      n.classList.remove("picked"); n.scrollIntoView(); document.querySelector("#v-side-close").click(); n.click(); document.querySelector("#v-from").click(); await new Promise((f) => setTimeout(f, ms + 60)); out.push(document.querySelectorAll(".sung").length); await new Promise((f) => setTimeout(f, 400)); out.push(document.querySelectorAll(".sung").length); }
    n.innerHTML = old; n.after(...rest); window.speechSynthesis.speak = say; return out;
  });
  assert.deepEqual(r, ["札幌/さっぽろ", 2, 0, "札幌/さっぽろ", 2, 0]); await v.click("#v-side-open");
});
await step("出力：ブロックを読み終えるまで色を残す", async () => {
  await v.evaluate(() => { const n = document.createElement("p"); n.id = "ut"; n.innerHTML = ["一つ目。", "二つ目。", "三つ目。"].map((t) => `<span class="s">${t}</span>`).join(""); const q = document.createElement("p"); q.id = "uu"; q.innerHTML = '<span class="s">次の段落。</span>'; document.querySelector("#book").append(n, q); window.say0 = window.speechSynthesis.speak; window.speechSynthesis.speak = (u) => { window.said = u; setTimeout(() => u.onstart({}), 5); }; n.scrollIntoView(); document.querySelector("#v-side-close").click(); n.click(); document.querySelector("#v-from").click(); });
  const lit = () => v.evaluate(() => [...document.querySelectorAll("#ut .s, #uu .s")].map((s) => [...s.querySelectorAll(".sung")].map((x) => x.textContent).join("").length)); const end = async () => { await v.evaluate(() => window.said.onend({})); await v.waitForTimeout(60); };
  await v.waitForTimeout(60); await end(); await v.waitForTimeout(300); await end(); await v.waitForTimeout(300); let r = await lit(); assert.deepEqual([r[0], r[1], r[3]], [4, 4, 0], String(r)); await v.screenshot({ path: shots + "/v8.png" });
  await v.evaluate(() => document.querySelector("#v-prev").click()); await v.waitForTimeout(60); r = await lit(); assert.deepEqual([r[0], r[2]], [4, 0], String(r)); await v.evaluate(() => document.querySelector("#v-next").click()); await v.waitForTimeout(60);
  await end(); r = await lit(); assert.deepEqual(r, [4, 4, 4, 0]); await v.waitForTimeout(350); r = await lit(); assert.deepEqual(r.slice(0, 3), [0, 0, 0]); assert.ok(r[3] > 0);
  await v.evaluate(() => { document.querySelector("#v-stop").click(); document.querySelector("#ut").remove(); document.querySelector("#uu").remove(); window.speechSynthesis.speak = window.say0; }); assert.equal(await v.locator(".sung, .lit").count(), 0); await v.click("#v-side-open");
});
await step("出力：目次", async () => { assert.ok(await v.locator("#toc-list li").count() > 0); await v.screenshot({ path: shots + "/v6.png" }); await v.locator("#toc-list a").first().click(); assert.ok(await v.isVisible("#v-side-open")); });
await step("外部への通信なし・エラーなし", async () => { assert.deepEqual(outside, []); assert.deepEqual(errors, []); });
await b.close();
