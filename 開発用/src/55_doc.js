// ===== DOCUMENT DATA =====
class BookDoc {
  static TYPES = ["heading", "para", "note", "figure", "table"];
  static create({ blocks, labels, source, title }) {
    let seq = 0;
    const now = new Date().toISOString();
    return {
      format: USER_SETTINGS.format,
      version: USER_SETTINGS.formatVersion,
      title,
      created: now,
      source,
      labels,
      words: {},
      seq: blocks.length,
      blocks: blocks.map((b) => {
        const out = { id: `k${++seq}`, type: b.type, page: b.regions[0].p, regions: b.regions };
        for (const k of ["level", "text", "ref", "box", "hidden", "near", "marks", "style", "role", "caption", "alt", "inner", "rows"]) if (b[k] !== undefined && b[k] !== "" && b[k] !== false && !(k === "marks" && b.type !== "figure")) out[k] = b[k];
        if (BookDoc.kindOf(b)) out.auto = BookDoc.kindOf(b);
        return out;
      })
    };
  }
  static normalize(raw) {
    const t = USER_SETTINGS.text;
    if (!raw || raw.format !== USER_SETTINGS.format || !Array.isArray(raw.blocks)) throw new Error(t.errNotOurs);
    if (raw.version > USER_SETTINGS.formatVersion) throw new Error(t.errNewer);
    const str = (v) => (typeof v === "string" ? v : "");
    const num = (v) => (Number.isFinite(v) ? v : 0);
    const spots = (list) => (Array.isArray(list) ? list : []).map((r) => ({ p: num(r.p), x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) }));
    const ids = new Set();
    let seq = num(raw.seq);
    const blocks = raw.blocks.filter((b) => b && BookDoc.TYPES.includes(b.type)).map((b) => {
      let id = /^[\w-]+$/.test(b.id) ? b.id : `k${++seq}`;
      while (ids.has(id)) id = `k${++seq}`;
      ids.add(id);
      const out = { id, type: b.type, page: num(b.page), regions: spots(b.regions) };
      for (const k of ["near", "marks"]) if (spots(b[k]).length) out[k] = spots(b[k]);
      if (b.whole) out.whole = true;
      if (b.style && str(b.style.font)) out.style = { font: b.style.font, size: num(b.style.size), wide: num(b.style.wide), track: num(b.style.track) };
      if (USER_SETTINGS.editor.textTypes.includes(b.auto)) out.auto = b.auto;
      if (b.type === "heading") out.level = Math.min(3, Math.max(1, num(b.level) || 3));
      for (const k of ["text", "ref", "role", "caption", "alt", "inner"]) if (str(b[k])) out[k] = b[k];
      if (/^[\w-]+$/.test(str(b.box))) out.box = b.box;
      if (/^[\w-]+$/.test(str(b.asset))) out.asset = b.asset;
      if (b.hidden) out.hidden = true;
      if (b.type === "table") out.rows = (Array.isArray(b.rows) ? b.rows : []).map((r) => (Array.isArray(r) ? r : []).map((c) => ({ t: str(c.t), cs: num(c.cs) || 1, rs: num(c.rs) || 1, h: !!c.h })));
      return out;
    });
    const words = {};
    for (const [k, v] of Object.entries(raw.words || {})) if (typeof v === "string") words[k] = v;
    const s = raw.source || {};
    return {
      format: raw.format, version: USER_SETTINGS.formatVersion, title: str(raw.title), created: str(raw.created),
      source: { name: str(s.name), fingerprint: str(s.fingerprint), from: num(s.from) || 1, count: num(s.count) },
      labels: (Array.isArray(raw.labels) ? raw.labels : []).map(str), words, seq, blocks,
      ...(raw.allRuby ? { allRuby: true } : {}), ...(raw.bodyOnly ? { bodyOnly: true } : {})
    };
  }
  static left(doc, b) {
    return !!doc.bodyOnly && !b.hidden && (!/^(heading|para)$/.test(b.type) || !!b.box);
  }
  static seen(doc, b) {
    return !b.hidden && !BookDoc.left(doc, b);
  }
  static kindOf(b) {
    const kind = b.type === "heading" ? `heading${b.level}` : b.type;
    return USER_SETTINGS.editor.textTypes.includes(kind) ? kind : "";
  }
  static sameStyle(a, b, loose) {
    return !!a && !!b && a.font === b.font && a.size === b.size && (loose || (a.wide === b.wide && a.track === b.track));
  }
  static texts(b) {
    if (b.type === "table") return [b.caption, ...b.rows.flat().map((c) => c.t)].filter(Boolean);
    if (b.type === "figure") return [b.caption, b.alt].filter(Boolean);
    return [b.text].filter(Boolean);
  }
  static pageCount(doc) {
    return Math.max(doc.source.count || 0, ...doc.blocks.map((b) => b.page + 1), 1);
  }
  static pageLabel(doc, p) {
    return doc.labels[p] || "";
  }
}

// ===== OUTPUT HTML =====
class HtmlExporter {
  constructor(maker) {
    this.maker = maker;
  }
  static css() {
    return UI.byId("viewer-css").textContent;
  }
  static js() {
    return UI.byId("viewer-js").textContent;
  }
  inline(text, doc, refs) {
    const esc = TextTool.escape;
    const runs = Markup.parse(text || "");
    const tokens = this.maker.tokens(runs, doc.words, this.maker.bookOf(doc));
    const chars = [];
    for (const r of runs) for (const c of r.t.split("")) chars.push({ c, r });
    const segs = (from, to) => {
      const out = [];
      for (let i = from; i < to; i++) {
        const last = out[out.length - 1];
        if (last && last.r === chars[i].r) last.t += chars[i].c; else out.push({ r: chars[i].r, t: chars[i].c });
      }
      return out;
    };
    const ruby = (t, y) => `<ruby>${esc(t)}<rp>（</rp><rt>${esc(y)}</rt><rp>）</rp></ruby>`;
    const paint = ({ r, t, full }, skipBold) => {
      let h = full ? full.map((x) => (x.r ? ruby(x.t, x.r) : esc(x.t))).join("") : esc(t);
      if (r.r && !r.silent && t === r.t) h = ruby(t, r.r);
      if (r.sup) h = /[A-Za-z]$/.test(runs[runs.indexOf(r) - 1]?.t || "") || (r.t !== USER_SETTINGS.termMark && TextTool.hasKanji(r.t)) ? `<sup>${h}</sup>` : `<sup class="mk${r.t.startsWith(t) ? " from" : ""}${r.t.endsWith(t) ? " to" : ""}">${h}</sup>`;
      return r.b && !skipBold ? `<b>${h}</b>` : h;
    };
    const joinTokens = [];
    for (const t of tokens) {
      const last = joinTokens[joinTokens.length - 1];
      const run = chars[t.start].r;
      if (last && run.r && !run.silent && last.runs.includes(run)) { last.end = t.end; last.r += t.r || t.s; last.runs.push(chars[t.end - 1].r); }
      else joinTokens.push({ ...t, runs: [run, chars[t.end - 1].r] });
    }
    const forced = joinTokens.map((t) => t.src === "ruby" || t.src === "user" || t.sure || (doc.allRuby && TextTool.hasKanji(t.s)));
    const tied = (i) => !!joinTokens[i] && !joinTokens[i].g && [joinTokens[i - 1], joinTokens[i]].every((t) => t && t.r && !t.sup && TextTool.hasKanji(t.s));
    joinTokens.forEach((t, i) => { if (forced[i - 1] && tied(i)) forced[i] = true; });
    for (let i = joinTokens.length - 2; i >= 0; i--) if (forced[i + 1] && tied(i + 1)) forced[i] = true;
    let html = "";
    let open = false;
    let closing = false;
    let terms = 0;
    for (const [at, t] of joinTokens.entries()) {
      const s = chars.slice(t.start, t.end).map((x) => x.c).join("");
      const mark = chars.slice(t.start, t.end).every((x) => x.r.sup);
      if (doc.bodyOnly && mark && s === USER_SETTINGS.termMark) { terms++; continue; }
      if (doc.bodyOnly && refs?.out.has(refs.get(s)) && (mark || (!/^[0-9]/.test(s) && !refs.raised.has(s)))) continue;
      if (closing && !/^[」』）)〉》】］”。！？!?]+$/.test(s)) { html += "</span>"; open = closing = false; }
      if (s === "\n") { html += open ? "</span><br>" : "<br>"; open = closing = false; continue; }
      if (!open) { html += '<span class="s">'; open = true; }
      if (t.g) html += '<i class="g"></i>';
      const parts = segs(t.start, t.end);
      if (doc.allRuby && t.r && !mark) TextTool.placeRuby(parts, t.r);
      const bold = parts.every((x) => x.r.b);
      const body = parts.map((x) => paint(x, bold)).join("");
      let h = body;
      const sup = parts.every((x) => x.r.sup);
      const key = sup && s === USER_SETTINGS.termMark ? `${s}#${terms++}` : s;
      const ref = (!/^[0-9]/.test(s) && !refs?.raised.has(s)) || sup ? refs?.get(key) : null;
      if (ref) {
        const first = refs.anchors.has(ref) ? "" : ` id="r-${ref}"`;
        refs.anchors.add(ref);
        const kana = t.r && t.r !== s && !USER_SETTINGS.markGlyph.test(s) ? `<span class="w" data-y="${esc(t.r)}"${forced[at] ? ' data-f="1"' : ""}>${esc(s)}</span>` : esc(s);
        h = `<a class="ref tag${USER_SETTINGS.markGlyph.test(s) ? " glyph" : ""}"${first} href="#${ref}">${kana}</a>`;
      }
      else if (t.r && t.r !== s) h = `<span class="w" data-y="${esc(t.r)}"${forced[at] ? ' data-f="1"' : ""}>${body}</span>`;
      else if (/^[、。，．]+$/.test(s)) h = `<span class="p">${body}</span>`;
      html += bold ? `<b>${h}</b>` : h;
      if (/[。！？!?]$/.test(s)) closing = true;
    }
    return open ? `${html}</span>` : html;
  }
  tag(b, doc, links) {
    const found = links.tags.get(b.id);
    if (!found) return null;
    const { label, rest, linked } = found;
    const body = this.inline(label, { ...doc, allRuby: false }).replace(/^<span class="s">|<\/span>$/g, "");
    const kind = USER_SETTINGS.markGlyph.test(label) ? " glyph" : "";
    const html = linked ? `<a class="tag${kind}" href="#r-${b.id}" title="${USER_SETTINGS.text.outBack}">${body}</a>` : `<span class="tag plain${kind}">${body}</span>`;
    return { rest, put: (text) => text.replace('<span class="s">', `<span class="s">${html}`) };
  }
  block(b, doc, assets, links) {
    const esc = TextTool.escape;
    const t = (x) => this.inline(x, doc, links.refs.get(b.id));
    const { rest: own, put = (x) => x } = this.tag(b, doc, links) || {};
    if (b.type === "heading") return `<h${b.level + 1} id="${b.id}">${t(b.text)}</h${b.level + 1}>`;
    if (b.type === "para") return `<p id="${b.id}">${put(t(own ?? b.text))}</p>`;
    if (b.type === "note") {
      if (links.heads.has(b.id)) return `<span id="${b.id}"></span>`;
      const text = own ?? b.text;
      const [, lead, rest] = USER_SETTINGS.termLead.exec(text) || [];
      const inner = lead ? `<p class="lead">${put(t(lead))}</p><p>${t(rest)}</p>` : `<p>${put(t(text))}</p>`;
      return `<aside class="note" id="${b.id}">${inner}</aside>`;
    }
    const caption = b.caption ? `<figcaption>${put(t(own ?? b.caption))}</figcaption>` : "";
    if (b.type === "table") {
      const rows = b.rows.map((r) => `<tr>${r.map((c) => {
        const tag = c.h ? "th" : "td";
        return `<${tag}${c.cs > 1 ? ` colspan="${c.cs}"` : ""}${c.rs > 1 ? ` rowspan="${c.rs}"` : ""}>${t(c.t)}</${tag}>`;
      }).join("")}</tr>`).join("");
      return `<figure class="table" id="${b.id}">${caption}<div class="scroll" tabindex="0"><table>${rows}</table></div></figure>`;
    }
    const a = assets.get(b.asset);
    const img = a ? `<img data-asset="${esc(b.asset)}" src="${esc(a.url)}" width="${a.w}" height="${a.h}" style="max-width:min(100%,${Math.round(a.show)}px)" data-show="${Math.round(a.show)}" alt="${esc(Markup.plain(b.alt || "").replace(/\n/g, " "))}">` : "";
    return `<figure id="${b.id}">${img}${b.alt ? `<p class="alt">${t(b.alt)}</p>` : ""}${caption}</figure>`;
  }
  // MARKS IN TEXT AND THEIR NOTES
  static labelOf(b) {
    const text = b.type === "note" || b.type === "para" ? b.text : b.caption;
    const m = USER_SETTINGS.markLabel.exec(text || "");
    if (!m) return null;
    const label = m[1] || m[2] || m[4] || m[5];
    if (m[5] && (b.type !== "note" || b.ref !== label)) return null;
    if (b.type === "para" && !b.ref?.startsWith(label)) return null;
    const rest = `${m[2] && !m[3] ? "**" : ""}${text.slice(m[0].length)}`;
    const plain = Markup.plain(rest).trim();
    return !plain || /^[\s0-9]+$/.test(plain) || (!m[5] && USER_SETTINGS.markInside.test(rest)) ? null : { label, rest };
  }
  static linkNotes(blocks, out = new Set()) {
    const { termMark, termTitle, termLead, termReach } = USER_SETTINGS;
    const links = { refs: new Map(), tags: new Map(), heads: new Set(), out };
    const anchors = new Set();
    const pageOf = (b) => b.regions[0]?.p ?? b.page;
    const paras = blocks.filter((b) => b.type === "para");
    const raised = new Set(paras.flatMap((b) => [...b.text.matchAll(/\^([^^\n]{1,20})\^/g)].map((m) => m[1])));
    const connect = (para, key, id) => {
      const map = links.refs.get(para.id) || links.refs.set(para.id, Object.assign(new Map(), { raised, anchors, out: links.out })).get(para.id);
      if (map.has(key)) return false;
      map.set(key, id);
      return true;
    };
    const mentions = (para, label) => (/^[0-9A-Za-z]/.test(label) ? Markup.parse(para.text).some((r, i, all) => r.sup && r.t === label && !/[A-Za-z]$/.test(all[i - 1]?.t || "")) : Markup.plain(para.text).includes(label));
    const spots = paras.flatMap((para) => Markup.parse(para.text).map((r, i, all) => ({ r, before: all.slice(0, i).map((x) => x.t).join("") })).filter((x) => x.r.sup && x.r.t === termMark).map((x, i) => ({ para, key: `${termMark}#${i}`, before: x.before })));
    const after = (at) => blocks[at - 1]?.type === "note" && (termTitle.test(Markup.plain(blocks[at - 1].text).trim()) || links.tags.get(blocks[at - 1].id)?.label === termMark && !links.tags.get(blocks[at - 1].id).linked);
    blocks.forEach((b, at) => {
      if (b.type === "heading") return;
      const own = pageOf(b);
      const found = HtmlExporter.labelOf(b);
      if (found) {
        const { label } = found;
        let i = at - 1;
        while (i >= 0 && (blocks[i].type !== "para" || blocks[i].ref)) i--;
        const near = /^[0-9]/.test(label) ? [own] : [own, own - 1];
        const hosts = [blocks[i], ...near.map((p) => paras.filter((x) => pageOf(x) === p)).find((l) => l.some((x) => x !== b && mentions(x, label))) || []].filter((x) => x && x !== b && x.type === "para" && mentions(x, label));
        const linked = hosts.filter((x) => connect(x, label, b.id)).length > 0;
        if (linked || (b.type !== "para" && /^[0-9]/.test(label))) links.tags.set(b.id, { ...found, linked });
        return;
      }
      const word = b.type === "note" && Markup.plain((termLead.exec(b.text)?.[1] || "").replace(/（[^）]*）$/, "")).trim();
      if (!word) return;
      const gap = (s) => s.before.length - s.before.lastIndexOf(word) - word.length;
      const spot = spots.filter((s) => s.before.includes(word) && Math.abs(pageOf(s.para) - own) <= 1 && gap(s) <= termReach && !links.refs.get(s.para.id)?.has(s.key)).sort((x, y) => gap(x) - gap(y))[0];
      if (spot) connect(spot.para, spot.key, b.id);
      if (spot || after(at)) links.tags.set(b.id, { label: termMark, rest: b.text, linked: !!spot });
    });
    blocks.forEach((b, at) => { if (b.type === "note" && termTitle.test(Markup.plain(b.text).trim()) && links.tags.get(blocks[at + 1]?.id)?.label === termMark) links.heads.add(b.id); });
    return links;
  }
  body(doc, assets) {
    const t = USER_SETTINGS.text;
    const all = doc.blocks.filter((b) => !b.hidden);
    const list = all.filter((b) => BookDoc.seen(doc, b));
    const links = HtmlExporter.linkNotes(all, new Set(all.filter((b) => !list.includes(b)).map((b) => b.id)));
    let html = "";
    let box = "";
    let page = -1;
    for (const b of list) {
      if (box && b.box !== box) { html += "</section>"; box = ""; }
      if (b.page !== page && !box) {
        page = b.page;
        const label = BookDoc.pageLabel(doc, page);
        if (label) html += `<div class="pg" id="pg-${page + 1}">${this.inline(t.outPage(label), doc)}</div>`;
      }
      if (b.box && !box) { html += '<section class="box">'; box = b.box; }
      html += this.block(b, doc, assets, links) + "\n";
    }
    return box ? `${html}</section>` : html;
  }
  hiddenAssets(doc, assets) {
    const esc = TextTool.escape;
    const imgs = doc.blocks.filter((b) => !BookDoc.seen(doc, b) && assets.has(b.asset)).map((b) => { const a = assets.get(b.asset); return `<img data-asset="${esc(b.asset)}" src="${esc(a.url)}" width="${a.w}" height="${a.h}" data-show="${Math.round(a.show)}">`; });
    return imgs.length ? `<template id="reflow-hidden">${imgs.join("")}</template>\n` : "";
  }
  build(doc, assets) {
    const esc = TextTool.escape;
    const t = USER_SETTINGS.text;
    const data = JSON.stringify({ ...doc, saved: new Date().toISOString() }).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");
    const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'";
    return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.title)}</title>
<style>${HtmlExporter.css()}</style>
</head>
<body>
${UI.byId("viewer-bar").innerHTML.trim()}
<main id="book">
<h1 class="title">${this.inline(doc.title, doc)}</h1>
${this.body(doc, assets)}</main>
<noscript><p class="nojs">${esc(t.outNoScript)}</p></noscript>
${this.hiddenAssets(doc, assets)}<script type="application/json" id="reflow-data">${data}<\/script>
<script>${HtmlExporter.js()}<\/script>
</body>
</html>`;
  }
  static split(doc, level) {
    const parts = [];
    let cur = null;
    for (const b of doc.blocks) {
      if (!cur || (b.type === "heading" && BookDoc.seen(doc, b) && b.level <= level && cur.blocks.some((x) => BookDoc.seen(doc, x)))) {
        const lead = [];
        if (cur) while (cur.blocks.length && cur.blocks[cur.blocks.length - 1].page === b.page && cur.blocks[cur.blocks.length - 1].hidden) lead.unshift(cur.blocks.pop());
        parts.push((cur = { title: b.type === "heading" ? Markup.plain(b.text).replace(/\n/g, " ") : "", blocks: lead }));
      }
      cur.blocks.push(b);
    }
    return parts.map((p) => ({ ...doc, title: p.title && parts.length > 1 ? `${doc.title}　${p.title}` : doc.title, part: p.title, blocks: p.blocks }));
  }
}

class HtmlImporter {
  static parse(html) {
    const dom = new DOMParser().parseFromString(html, "text/html");
    const node = dom.getElementById("reflow-data");
    if (!node) throw new Error(USER_SETTINGS.text.errNotOurs);
    const doc = BookDoc.normalize(JSON.parse(node.textContent));
    const assets = new Map();
    const stored = dom.getElementById("reflow-hidden")?.content.querySelectorAll("img[data-asset]") || [];
    for (const img of [...dom.querySelectorAll("img[data-asset]"), ...stored]) {
      const url = img.getAttribute("src") || "";
      if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) assets.set(img.dataset.asset, { url, w: Number(img.getAttribute("width")) || 0, h: Number(img.getAttribute("height")) || 0, show: Number(img.dataset.show) || 0 });
    }
    return { doc, assets };
  }
}
