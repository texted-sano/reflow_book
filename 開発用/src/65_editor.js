// ===== EDITOR =====
class Editor {
  constructor(app) {
    this.app = app;
    this.selected = null;
    this.drawing = null;
    this.layout = new PaneLayout();
    this.pageView = new PageView(this);
    this.listView = new ListView(this);
    const handle = UI.byId("main-splitter");
    this.splitter = new Splitter(handle, { box: UI.byId("view-edit"), across: () => true, value: () => this.layout.state.main, change: (v) => this.layout.set({ main: v }) });
    this.pops = [
      new PopOut(this, { kind: "page", view: this.pageView, back: (pane) => handle.before(pane) }),
      new PopOut(this, { kind: "list", view: this.listView, back: (pane) => handle.after(pane) })
    ];
    this.bindings = [];
    const on = (node, name, fn) => { node.addEventListener(name, fn); this.bindings.push([node, name, fn]); };
    on(UI.byId("btn-add-figure"), "click", () => this.startDraw(null));
    on(UI.byId("btn-add-text"), "click", () => this.addText());
    on(UI.byId("show-readings"), "change", () => { this.commit(); this.listView.refresh({ id: this.selected }); });
    const { layer } = this.pageView;
    on(layer, "pointerdown", (e) => this.pointerDown(e));
    on(layer, "pointermove", (e) => this.pointerMove(e));
    on(layer, "pointerup", (e) => this.pointerUp(e));
    const { list } = this.listView;
    const tools = UI.byId("list-tools");
    on(tools, "pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
    on(tools, "click", (e) => { const n = e.target.closest("button[data-act]"); if (n) this.act(n.dataset.act); });
    on(UI.byId("tool-type"), "change", (e) => this.setType(e.target.value));
    on(UI.byId("pane-list"), "keydown", (e) => this.onKey(e));
    on(list, "pointerdown", (e) => { const n = e.target.closest(".shown"); if (n && e.button === 0 && e.pointerType !== "touch") { e.preventDefault(); this.write(n, e); } });
    on(list, "click", (e) => this.onClick(e));
    on(list, "focusin", (e) => { if (e.target.matches("textarea")) this.select(e.target.closest(".card").dataset.id, "list"); });
    for (const area of [document, UI.byId("pane-list"), UI.byId("pane-page")]) {
      on(area, "pointerdown", (e) => { this.pressed = e.target; });
      on(area, "click", (e) => { if (Editor.outside(e.target) && Editor.outside(this.pressed)) this.select(null, "list"); });
    }
    on(list, "change", (e) => this.onChange(e));
    on(list, "input", (e) => { if (e.target.matches("textarea")) this.typing(e.target); });
    this.sorter = new CardSorter(this);
    on(document, "keydown", (e) => { if (e.key === "Escape") this.escape(); });
    on(UI.byId("token-form"), "submit", (e) => this.saveToken(e));
  }
  get doc() {
    return this.app.doc;
  }
  get page() {
    return this.listView.page;
  }
  open() {
    this.pageView.setZoom(1);
    this.showPage(this.doc.blocks.find((b) => !b.hidden)?.page || 0);
  }
  escape() {
    if (this.drawing) this.endDraw();
    this.sorter.cancel();
  }
  static outside(node) {
    return !node?.closest(".card, .splitter, #page-layer, #list-tools, dialog, button, a, input, select, label, summary");
  }
  gather() {
    for (const p of this.pops) p.close();
  }
  clamp(p) {
    return Math.min(BookDoc.pageCount(this.doc) - 1, Math.max(0, p));
  }
  showPage(p) {
    if (!this.doc) return;
    const page = this.clamp(p);
    this.commit();
    this.sorter.cancel();
    this.selected = null;
    this.endDraw();
    this.pageView.show(page);
    this.listView.show(page);
    UI.byId("btn-add-figure").disabled = !this.app.pdfData;
  }
  renderPages() {
    UI.byId("btn-add-figure").disabled = !this.app.pdfData;
    this.pageView.render();
  }
  blocksOn(page) {
    return this.doc.blocks.filter((b) => b.page === page);
  }
  static fit(a) {
    a.style.height = "auto";
    a.style.height = `${a.scrollHeight + 2}px`;
  }
  static area(name, value, label, rows = 1) {
    const a = UI.el("textarea");
    a.name = name;
    a.value = value || "";
    a.rows = rows;
    a.setAttribute("aria-label", label);
    return a;
  }
  typing(area) {
    Editor.fit(area);
    const shown = area.parentElement.querySelector(".shown");
    if (shown) Editor.paint(shown, area.value);
  }
  static pair(b, at, label) {
    const n = UI.el("div", "pair");
    const area = Editor.area(at.name, Editor.valueOf(b, at), label);
    if (at.name === "cell") Object.assign(area.dataset, { row: at.row, col: at.col });
    n.append(area, Editor.shown(b, at));
    return n;
  }
  static field(label, node) {
    const l = UI.el("div", "field");
    l.append(UI.el("span", "", label), node);
    return l;
  }
  static button(act, text, title) {
    const b = UI.el("button", "small", text);
    b.type = "button";
    b.dataset.act = act;
    if (title) b.title = title;
    return b;
  }
  static valueOf(b, { name, row, col }) {
    return (name === "cell" ? b.rows?.[row]?.[col]?.t : b[name]) || "";
  }
  static paint(node, text) {
    node.classList.toggle("same", !text || Markup.plain(text) === text);
    node.replaceChildren(...Markup.parse(text).map((r) => {
      let n = r.t;
      if (r.r && !r.silent) { n = UI.el("ruby", "", r.t); n.append(UI.el("rt", "", r.r)); }
      if (r.sup) n = UI.el("sup", "", r.t);
      if (!r.b) return n;
      const bold = UI.el("b");
      bold.append(n);
      return bold;
    }));
  }
  static shown(b, at) {
    const n = UI.el("div", "shown");
    Object.assign(n.dataset, at);
    Editor.paint(n, Editor.valueOf(b, at));
    return n;
  }
  static typeOf(b) {
    return b.type === "heading" ? `heading${b.level}` : b.type;
  }
  card(b, no) {
    const t = USER_SETTINGS.text;
    const card = UI.el("article", "card");
    card.dataset.id = b.id;
    card.dataset.type = b.type;
    card.tabIndex = -1;
    card.classList.toggle("on", b.id === this.selected);
    const head = UI.el("div", "card-head");
    const kind = UI.el("span", "kind", b.role === "furniture" && b.hidden ? t.furniture : t.types[Editor.typeOf(b)]);
    card.append(head);
    if (b.hidden) {
      card.dataset.hidden = "";
      head.append(kind, UI.el("span", "peek", TextTool.shorten(Markup.plain(b.text || b.caption || b.inner || ""), 40)), Editor.button("show", "表示に戻す"));
      return card;
    }
    head.title = t.dragHint;
    head.append(UI.el("span", "badge", String(no)), kind);
    if (b.type === "figure" && !b.alt) head.append(UI.el("span", "chip", t.altShort));
    head.append(this.cardTools(b));
    const readings = UI.byId("show-readings").checked;
    card.classList.toggle("reading", readings);
    if (b.type === "figure") this.figureBody(card, b);
    else if (b.type === "table") this.tableBody(card, b);
    else card.append(Editor.pair(b, { name: "text" }, "文章"));
    if (readings) card.append(this.readings(b));
    return card;
  }
  cardTools(b) {
    const t = USER_SETTINGS.text;
    const { here, at } = this.neighbors(b);
    const off = { up: at === 0, down: at === here.length - 1, merge: !Editor.isText(b) || !Editor.isText(here[at - 1]) };
    const box = UI.el("span", "card-tools");
    for (const [act, [text, title]] of Object.entries(t.cardTools)) {
      const n = Editor.button(act, act === "box" && b.box ? t.boxOut : text, title);
      n.disabled = !!off[act];
      if (act === "box") n.setAttribute("aria-pressed", String(!!b.box));
      box.append(n);
      const above = act === "box" && b.box && this.above(b)?.box;
      if (above) box.append(Editor.button("box-edge", ...(above === b.box ? t.boxCut : t.boxJoin)));
    }
    const grip = UI.el("span", "grip");
    grip.setAttribute("aria-hidden", "true");
    box.append(grip);
    return box;
  }
  above(b) {
    const shown = this.doc.blocks.filter((x) => !x.hidden);
    return shown[shown.indexOf(b) - 1];
  }
  static isText(b) {
    return /^(para|note|heading)$/.test(b?.type);
  }
  figureBody(card, b) {
    const a = this.app.assets.get(b.asset);
    if (a) {
      const img = UI.el("img", "thumb");
      img.src = a.url;
      img.alt = "";
      card.append(img);
    }
    const alt = Editor.area("alt", b.alt, "代替テキスト");
    alt.placeholder = USER_SETTINGS.text.altHint;
    card.append(Editor.field("説明文（キャプション）", Editor.pair(b, { name: "caption" }, "説明文")), Editor.field("代替テキスト（読み上げで伝える図の内容）", alt));
    if (!b.inner) return;
    const inner = UI.el("details", "inner muted");
    inner.append(UI.el("summary", "", USER_SETTINGS.text.innerText), UI.el("p", "selectable", b.inner));
    card.append(inner);
  }
  tableBody(card, b) {
    card.append(Editor.field("説明文（キャプション）", Editor.pair(b, { name: "caption" }, "説明文")));
    const wrap = UI.el("div", "table-wrap");
    const table = UI.el("table");
    b.rows.forEach((r, i) => {
      const tr = UI.el("tr");
      r.forEach((c, k) => {
        const td = UI.el(c.h ? "th" : "td");
        td.colSpan = c.cs;
        td.rowSpan = c.rs;
        td.append(Editor.pair(b, { name: "cell", row: i, col: k }, `${i + 1}行目 ${k + 1}番目`));
        tr.append(td);
      });
      table.append(tr);
    });
    wrap.append(table);
    card.append(wrap);
  }
  // TOOLS
  get block() {
    return this.doc?.blocks.find((b) => b.id === this.selected);
  }
  neighbors(b) {
    const here = this.blocksOn(b.page).filter((x) => !x.hidden);
    return { here, at: here.indexOf(b) };
  }
  renderTools() {
    const t = USER_SETTINGS.text;
    const b = this.block;
    const live = b && !b.hidden ? b : null;
    const bar = UI.byId("list-tools");
    const type = UI.byId("tool-type");
    const no = UI.byId("tool-no");
    const at = live ? this.neighbors(live).at : -1;
    const kind = !live || Editor.isText(live) ? "text" : live.type;
    for (const n of bar.querySelectorAll("[data-for]")) n.hidden = n.dataset.for !== kind;
    for (const n of bar.querySelectorAll("button")) n.disabled = !live;
    no.textContent = live ? at + 1 : "–";
    type.disabled = !live;
    if (!live) { type.replaceChildren(UI.el("option", "", b ? t.hiddenPicked : t.unpicked)); return; }
    no.dataset.type = live.type;
    const kinds = kind === "text" ? ["heading1", "heading2", "heading3", "para", "note"] : [kind];
    type.replaceChildren(...kinds.map((k) => { const o = UI.el("option", "", t.types[k]); o.value = k; return o; }));
    type.value = Editor.typeOf(live);
    type.disabled = kinds.length < 2;
    if (!this.app.pdfData) for (const n of bar.querySelectorAll('[data-act="recut"], [data-act="to-image"]')) n.disabled = true;
  }
  readings(b) {
    const box = UI.el("div", "tokens");
    const add = (text, field, row, col) => {
      if (!text) return;
      const line = UI.el("p");
      for (const k of this.app.maker.tokens(Markup.parse(text), this.doc.words, this.app.maker.bookOf(this.doc))) {
        if (!TextTool.hasKanji(k.s) && !k.r) { line.append(k.s); continue; }
        const btn = UI.el("button", "token");
        btn.type = "button";
        btn.dataset.act = "token";
        btn.dataset.src = k.src || "";
        Object.assign(btn.dataset, { s: k.s, r: k.r || "", start: k.start, end: k.end, field, row: row ?? "", col: col ?? "" });
        const ruby = UI.el("ruby", "", k.s);
        ruby.append(UI.el("rt", "", k.r || USER_SETTINGS.text.unread));
        btn.append(ruby);
        line.append(btn);
      }
      box.append(line);
    };
    if (b.type === "table") { add(b.caption, "caption"); b.rows.forEach((r, i) => r.forEach((c, k) => add(c.t, "cell", i, k))); }
    else if (b.type === "figure") { add(b.caption, "caption"); add(b.alt, "alt"); }
    else add(b.text, "text");
    return box;
  }
  refresh(focus) {
    if (!this.doc) return;
    this.pageView.renderLayer();
    if (focus?.quiet && !UI.byId("show-readings").checked) this.listView.sync(); else this.listView.refresh(focus);
  }
  select(id, from) {
    if (this.selected === id && from !== "page") return;
    this.commit();
    this.selected = id;
    this.listView.mark(id);
    if (from === "page") this.listView.reveal(id);
    this.renderTools();
    this.pageView.mark(id);
    if (from !== "page") this.pageView.reveal();
  }
  // CHANGES
  onChange(e) {
    this.keep(e.target);
  }
  dirty(area) {
    const b = this.doc?.blocks.find((x) => x.id === area.closest(".card")?.dataset.id);
    return !!b && Markup.lines(area.value) !== Editor.valueOf(b, { ...area.dataset, name: area.name });
  }
  keep(area) {
    if (!area.name || !this.dirty(area)) return;
    const { name } = area;
    const b = this.doc.blocks.find((x) => x.id === area.closest(".card").dataset.id);
    const v = Markup.lines(area.value);
    if (name === "cell") this.setCell(b, Number(area.dataset.row), Number(area.dataset.col), v); else this.app.updateBlock(b.id, { [name]: v }, true);
  }
  commit() {
    if (this.selected && this.doc) this.listView.cardOf(this.selected)?.querySelectorAll("textarea").forEach((a) => this.keep(a));
  }
  setType(v) {
    const id = this.selected;
    this.commit();
    this.app.updateBlock(id, /^heading/.test(v) ? { type: "heading", level: Number(v.slice(-1)) } : { type: v });
  }
  write(node, e) {
    const { id } = node.closest(".card").dataset;
    const { name, row, col } = node.dataset;
    const n = e ? Editor.offsetAt(node, e) : 0;
    this.select(id, "list");
    const at = row === undefined ? "" : `[data-row="${row}"][data-col="${col}"]`;
    const area = this.listView.cardOf(id)?.querySelector(`textarea[name="${name}"]${at}`);
    if (!area) return;
    const pos = Markup.rawAt(area.value, n);
    area.focus({ preventScroll: true });
    area.setSelectionRange(pos, pos);
  }
  static offsetAt(node, e) {
    const doc = node.ownerDocument;
    const hit = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
    const range = hit ? { startContainer: hit.offsetNode, startOffset: hit.offset } : doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (!range) return 0;
    let n = 0;
    const walk = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode;
      const reading = !!t.parentElement.closest("rt");
      if (t === range.startContainer) return n + (reading ? 0 : range.startOffset);
      if (!reading) n += t.data.length;
    }
    return n;
  }
  onKey(e) {
    if (e.key === "Enter" && !e.isComposing && e.target.matches(".card textarea") && e.target.selectionStart === e.target.selectionEnd) {
      const pos = Markup.breakAt(e.target.value, e.target.selectionStart);
      if (pos !== e.target.selectionStart) e.target.setSelectionRange(pos, pos);
    }
    const act = e.altKey && !e.ctrlKey ? { ArrowUp: "up", ArrowDown: "down" }[e.key] : (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" ? "bold" : null;
    if (act && this.block) { e.preventDefault(); this.act(act); }
    if (e.key === "Escape" && !this.drawing && !this.sorter.id && this.selected && !e.isComposing) this.select(null, "list");
  }
  setCell(b, row, col, t) {
    this.app.updateBlock(b.id, { rows: b.rows.map((r, i) => (i === row ? r.map((c, k) => (k === col ? { ...c, t } : c)) : r)) }, true);
  }
  setBox(b, on) {
    if (!on) {
      const list = this.doc.blocks;
      const at = list.indexOf(b);
      const seq = this.doc.seq + 1;
      this.app.update({ seq, blocks: list.map((x, i) => (x === b ? { ...x, box: undefined } : x.box === b.box && i > at ? { ...x, box: `s${seq}` } : x)) });
      return;
    }
    const shown = this.doc.blocks.filter((x) => !x.hidden);
    const at = shown.indexOf(b);
    const box = shown[at - 1]?.box || shown[at + 1]?.box || `s${this.doc.seq + 1}`;
    this.app.update({ seq: this.doc.seq + 1, blocks: this.doc.blocks.map((x) => (x === b ? { ...x, box } : x)) });
  }
  setBoxEdge(b, above) {
    const seq = this.doc.seq + 1;
    const from = above === b.box ? this.doc.blocks.indexOf(b) : 0;
    const box = above === b.box ? `s${seq}` : above;
    this.app.update({ seq, blocks: this.doc.blocks.map((x, i) => (i >= from && x.box === b.box ? { ...x, box } : x)) });
  }
  moveBlock(id, beforeId) {
    const list = [...this.doc.blocks];
    const from = list.findIndex((b) => b.id === id);
    const [b] = list.splice(from, 1);
    const at = beforeId ? list.findIndex((x) => x.id === beforeId) : list.reduce((n, x, i) => (x.page === b.page && !x.hidden ? i + 1 : n), 0);
    const near = (x) => x.page === b.page && !x.hidden;
    list.splice(at, 0, { ...b, box: Editor.boxBetween(b, list.slice(0, at).findLast(near), list.slice(at).find(near)) });
    this.app.update({ blocks: list }, { id });
  }
  static boxBetween(b, prev, next) {
    if (prev?.box && prev.box === next?.box) return prev.box;
    return b.box && (prev?.box === b.box || next?.box === b.box) ? b.box : undefined;
  }
  onClick(e) {
    const btn = e.target.closest("button[data-act]");
    const card = e.target.closest(".card");
    if (!card) return;
    const b = this.doc.blocks.find((x) => x.id === card.dataset.id);
    if (btn?.dataset.act === "token") this.openToken(b, btn);
    else if (btn?.dataset.act === "show") { this.selected = b.id; this.app.updateBlock(b.id, { hidden: undefined, role: undefined }); }
    else this.select(card.dataset.id, "list");
    if (btn?.closest(".card-tools")) this.act(btn.dataset.act);
  }
  act(name) {
    const area = this.listView.cardOf(this.selected)?.querySelector('textarea[name="text"]');
    const from = area?.selectionStart;
    const to = area?.selectionEnd;
    this.commit();
    const b = this.block;
    if (!b) return;
    const { here, at } = this.neighbors(b);
    if (/^(up|down)$/.test(name)) this.listView.hold = b.id;
    if (name === "bold" && !Editor.isText(b)) return;
    const acts = {
      up: () => { if (at > 0) this.moveBlock(b.id, here[at - 1].id); },
      down: () => { if (at < here.length - 1) this.moveBlock(b.id, here[at + 2]?.id); },
      hide: () => { this.selected = null; this.app.update({ blocks: this.doc.blocks.map((x) => (x === b ? { ...b, hidden: true } : x)) }); this.app.notice(USER_SETTINGS.text.hid); },
      split: () => this.split(b, from),
      merge: () => this.merge(b, here[at - 1]),
      bold: () => this.wrap(b, from, to, "bold"),
      ruby: () => this.wrap(b, from, to, "ruby"),
      box: () => this.setBox(b, !b.box),
      "box-edge": () => this.setBoxEdge(b, this.above(b).box),
      recut: () => this.startDraw(b.id),
      "to-image": () => this.tableToImage(b),
      "head-row": () => this.app.updateBlock(b.id, { rows: b.rows.map((r, i) => (i ? r : r.map((c) => ({ ...c, h: !b.rows[0].every((x) => x.h) })))) })
    };
    acts[name]?.();
    if (/^(up|down)$/.test(name)) this.listView.cardOf(b.id)?.focus({ preventScroll: true });
  }
  need(kind) {
    this.app.notice(USER_SETTINGS.text.needPick[kind]);
  }
  split(b, at) {
    const pos = Markup.safeCut(b.text, at);
    const [a, z] = [b.text.slice(0, pos).trim(), b.text.slice(pos).trim()];
    if (!a || !z) { this.need("split"); return; }
    const id = this.app.nextId();
    this.app.update({ seq: this.doc.seq + 1, blocks: this.doc.blocks.flatMap((x) => (x === b ? [{ ...b, text: a }, { ...b, id, text: z, ref: undefined }] : [x])) });
  }
  merge(b, prev) {
    if (!prev || !/^(para|note|heading)$/.test(prev.type)) return;
    this.selected = prev.id;
    this.app.update({ blocks: this.doc.blocks.filter((x) => x !== b).map((x) => (x === prev ? { ...prev, text: TextTool.join(prev.text, b.text), regions: [...prev.regions, ...b.regions] } : x)) }, { id: prev.id });
  }
  wrap(b, from, to, kind) {
    const s = b.text;
    const picked = s.slice(from, to);
    if (!picked) { this.need(kind); return; }
    let text;
    let shift = 0;
    let size = picked.length;
    if (kind === "ruby") {
      if (/[《》｜*^\n]/.test(picked)) { this.need(kind); return; }
      const r = this.app.maker.tokens([{ t: picked }], this.doc.words).map((k) => k.r || k.s).join("");
      const made = `｜${picked}《${r}》`;
      text = s.slice(0, from) + made + s.slice(to);
      size = made.length;
    } else if (/^\*\*[^*]*\*\*$/.test(picked)) { text = s.slice(0, from) + picked.slice(2, -2) + s.slice(to); size -= 4; }
    else if (s.slice(from - 2, from) === "**" && s.slice(to, to + 2) === "**") { text = s.slice(0, from - 2) + picked + s.slice(to + 2); shift = -2; }
    else if (/\*/.test(picked)) { this.need(kind); return; }
    else { text = `${s.slice(0, from)}**${picked}**${s.slice(to)}`; shift = 2; }
    this.app.updateBlock(b.id, { text });
    const area = this.listView.cardOf(b.id)?.querySelector('textarea[name="text"]');
    area?.focus({ preventScroll: true });
    area?.setSelectionRange(from + shift, from + shift + size);
  }
  addText() {
    const id = this.app.nextId();
    this.insert({ id, type: "para", page: this.page, regions: [], text: "" });
    this.select(id, "page");
    this.listView.cardOf(id)?.querySelector("textarea").focus();
  }
  insert(block) {
    const list = [...this.doc.blocks];
    let at = list.findIndex((b) => b.id === this.selected && b.page === block.page);
    if (at < 0) at = list.reduce((n, x, i) => (x.page <= block.page && !x.hidden ? i : n), -1);
    list.splice(at + 1, 0, block);
    this.app.update({ seq: this.doc.seq + 1, blocks: list });
  }
  // READING
  openToken(b, btn) {
    this.token = { id: b.id, ...btn.dataset };
    UI.byId("token-title").textContent = USER_SETTINGS.text.tokenTitle(btn.dataset.s);
    UI.byId("token-reading").value = btn.dataset.r;
    const dialog = UI.byId("token-dialog");
    btn.ownerDocument.body.append(dialog);
    dialog.showModal();
    UI.byId("token-reading").select();
  }
  saveToken(e) {
    const k = this.token;
    const how = e.submitter?.value;
    const r = TextTool.hiragana(UI.byId("token-reading").value.replace(/[\s　《》｜]/g, ""));
    if (!k || !r) return;
    if (how === "all") { this.app.update({ words: { ...this.doc.words, [k.s]: r } }); return; }
    const b = this.doc.blocks.find((x) => x.id === k.id);
    const set = (text) => Markup.setReading(text, Number(k.start), Number(k.end), r);
    if (k.field === "cell") this.setCell(b, Number(k.row), Number(k.col), set(b.rows[k.row][k.col].t));
    else this.app.updateBlock(b.id, { [k.field]: set(b[k.field]) });
  }
  // REGION
  startDraw(id) {
    const t = USER_SETTINGS.text;
    this.drawing = { id };
    this.pageView.layer.classList.add("drawing");
    UI.byId("draw-note").textContent = id ? t.drawFix : t.drawAdd;
    UI.byId("draw-note").hidden = false;
  }
  endDraw() {
    this.drawing?.box?.remove();
    this.drawing = null;
    this.pageView.layer.classList.remove("drawing");
    UI.byId("draw-note").hidden = true;
  }
  point(e) {
    const r = this.pageView.layer.getBoundingClientRect();
    const c = (v) => Math.min(1, Math.max(0, v));
    return { x: c((e.clientX - r.left) / r.width), y: c((e.clientY - r.top) / r.height) };
  }
  pointerDown(e) {
    const { layer } = this.pageView;
    if (!this.drawing) {
      const hits = [...layer.querySelectorAll(".region")].filter((n) => { const r = n.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
      const top = hits.sort((a, b) => a.offsetWidth * a.offsetHeight - b.offsetWidth * b.offsetHeight)[0];
      if (top) { this.select(top.dataset.id, "page"); this.app.output.follow(top.dataset.id); } else this.select(null, "list");
      return;
    }
    e.preventDefault();
    layer.setPointerCapture(e.pointerId);
    this.drawing.start = this.point(e);
    this.drawing.box = UI.el("div", "rubber");
    layer.append(this.drawing.box);
  }
  pointerMove(e) {
    if (!this.drawing?.start) return;
    const r = this.rectTo(e);
    this.drawing.box.style.cssText = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%`;
  }
  rectTo(e) {
    const a = this.drawing.start;
    const b = this.point(e);
    return { p: this.pageView.page, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  }
  async pointerUp(e) {
    if (!this.drawing?.start) return;
    const r = this.rectTo(e);
    const { id } = this.drawing;
    this.endDraw();
    if (r.w < USER_SETTINGS.figure.minDrag || r.h < USER_SETTINGS.figure.minDrag) return;
    const asset = await this.addAsset(r);
    if (id) this.app.updateBlock(id, { asset, regions: [r] });
    else {
      const fresh = this.app.nextId();
      this.insert({ id: fresh, type: "figure", page: r.p, regions: [r], asset });
      this.select(fresh, "page");
    }
  }
  async addAsset(r) {
    const key = `u${Date.now().toString(36)}`;
    this.app.assets.set(key, await this.app.cutter.cut(this.doc.source.from + r.p, r));
    return key;
  }
  async tableToImage(b) {
    const asset = await this.addAsset(b.regions[0]);
    this.app.updateBlock(b.id, { type: "figure", asset, rows: undefined, inner: b.rows.flat().map((c) => Markup.plain(c.t)).filter(Boolean).join(" ") });
  }
  destroy() {
    this.sorter.destroy();
    this.splitter.destroy();
    for (const x of [...this.pops, this.pageView, this.listView]) x.destroy();
    for (const [node, name, fn] of this.bindings) node.removeEventListener(name, fn);
  }
}

// ===== WORD PANEL =====
class WordPanel {
  constructor(app) {
    this.app = app;
    this.dialog = UI.byId("word-dialog");
    this.bindings = [];
    const on = (node, name, fn) => { node.addEventListener(name, fn); this.bindings.push([node, name, fn]); };
    on(UI.byId("btn-words"), "click", () => { this.dialog.showModal(); this.refresh(); });
    on(UI.byId("word-filter"), "change", () => this.render());
    on(UI.byId("word-search"), "input", () => this.render());
    on(UI.byId("word-body"), "change", (e) => this.change(e));
    on(UI.byId("word-body"), "click", (e) => this.jump(e));
  }
  static collect(app) {
    const map = new Map();
    const { doc, maker } = app;
    for (const b of doc.blocks) {
      if (b.hidden) continue;
      for (const text of BookDoc.texts(b)) {
        const plain = Markup.plain(text);
        for (const k of maker.tokens(Markup.parse(text), doc.words, maker.bookOf(doc))) {
          if (!TextTool.hasKanji(k.s) || /^名詞-数/.test(k.pos)) continue;
          const key = `${k.s}|${k.r}`;
          const e = map.get(key) || map.set(key, { s: k.s, r: k.r, src: k.src || "", n: 0, id: b.id, page: b.page, text: plain, start: k.start, end: k.end }).get(key);
          e.n++;
          if (k.src === "none" || (k.src === "doubt" && e.src !== "none")) e.src = k.src;
        }
      }
    }
    const readings = new Map();
    for (const e of map.values()) readings.set(e.s, (readings.get(e.s) || 0) + 1);
    return [...map.values()].map((e) => ({ ...e, check: !doc.words[e.s] && (e.src === "none" || e.src === "doubt" || readings.get(e.s) > 1) }));
  }
  refresh() {
    if (!this.dialog.open) return;
    this.items = WordPanel.collect(this.app);
    this.render();
  }
  render() {
    const t = USER_SETTINGS.text;
    const cfg = USER_SETTINGS.editor;
    const mode = UI.byId("word-filter").value;
    const q = UI.byId("word-search").value.trim();
    const words = this.app.doc.words;
    const rank = (e) => (e.src === "none" ? 0 : e.check ? 1 : 2);
    const list = this.items.filter((e) => (mode === "check" ? e.check : mode === "fixed" ? words[e.s] : true) && (!q || e.s.includes(q) || e.r.includes(q))).sort((a, b) => rank(a) - rank(b) || b.n - a.n);
    UI.byId("word-count").textContent = t.readingsCount(this.items.length, this.items.filter((e) => e.check).length);
    const rows = list.slice(0, cfg.wordsShown).map((e) => {
      const tr = UI.el("tr");
      const word = UI.el("td", "word", e.s);
      const input = UI.el("input");
      input.type = "text";
      input.value = e.r;
      input.dataset.s = e.s;
      input.placeholder = t.unread;
      input.setAttribute("aria-label", t.tokenTitle(e.s));
      const td = UI.el("td");
      td.append(input);
      const ex = UI.el("td", "example");
      const btn = UI.el("button", "link");
      btn.dataset.page = e.page;
      btn.dataset.id = e.id;
      btn.append(e.text.slice(Math.max(0, e.start - cfg.exampleSpan), e.start), UI.el("b", "", e.s), e.text.slice(e.end, e.end + cfg.exampleSpan));
      ex.append(btn);
      tr.append(word, td, UI.el("td", "num", String(e.n)), ex);
      return tr;
    });
    UI.byId("word-body").replaceChildren(...rows);
    UI.byId("word-note").textContent = !list.length ? t.readingsNone : list.length > cfg.wordsShown ? t.readingsMore(list.length - cfg.wordsShown) : "";
  }
  change(e) {
    const { s } = e.target.dataset;
    const r = TextTool.hiragana(e.target.value.replace(/[\s　《》｜]/g, ""));
    const words = { ...this.app.doc.words };
    if (r) words[s] = r; else delete words[s];
    this.app.update({ words });
  }
  jump(e) {
    const btn = e.target.closest("button[data-id]");
    if (!btn) return;
    this.dialog.close();
    this.app.editor.showPage(Number(btn.dataset.page));
    this.app.editor.select(btn.dataset.id, "page");
  }
  destroy() {
    for (const [node, name, fn] of this.bindings) node.removeEventListener(name, fn);
  }
}

// ===== OUTPUT PANEL =====
class OutputPanel {
  constructor(app) {
    this.app = app;
    this.bindings = [];
    const on = (node, name, fn) => { node.addEventListener(name, fn); this.bindings.push([node, name, fn]); };
    on(UI.byId("btn-preview"), "click", () => this.preview());
    on(UI.byId("step-edit"), "click", () => this.close());
    on(UI.byId("preview-close"), "click", () => this.close());
    on(UI.byId("preview-width"), "click", (e) => { const b = e.target.closest("button"); if (b) this.setWidth(b.dataset.width); });
    on(document, "keydown", (e) => { if (e.key === "Escape") this.close(); });
    on(UI.byId("preview-side"), "click", (e) => { const b = e.target.closest("button"); if (b) this.setSide(b.dataset.side === "on"); });
    const { layout } = app.editor;
    this.splitter = new Splitter(UI.byId("preview-splitter"), { box: UI.byId("preview-body"), across: () => true, value: () => layout.state.compare, change: (v) => layout.set({ compare: v }) });
    this.arrange();
    on(UI.byId("btn-export"), "click", () => this.open());
    on(UI.byId("export-split"), "change", () => this.renderSplit());
    on(UI.byId("export-run"), "click", () => this.export());
  }
  setWidth(kind) {
    const w = USER_SETTINGS.previewWidths[kind];
    UI.byId("preview-frame").style.width = w ? `${w}px` : "100%";
    for (const b of UI.byId("preview-width").children) b.setAttribute("aria-pressed", String(b.dataset.width === kind));
  }
  // PAGE AND PREVIEW SIDE BY SIDE
  setSide(on) {
    const { editor } = this.app;
    editor.layout.set({ side: on });
    this.arrange();
    if (on) { editor.pageView.setZoom(1); this.track(); }
  }
  arrange() {
    const { layout, pageView } = this.app.editor;
    const on = layout.state.side && UI.byId("preview-dialog").open;
    const pane = UI.byId("pane-page");
    const here = pane.ownerDocument === document;
    const slot = UI.byId("preview-page");
    if (here && on !== slot.contains(pane)) {
      if (on) slot.append(pane); else UI.byId("main-splitter").before(pane);
      pageView.watch();
    }
    UI.byId("preview-body").classList.toggle("side", on && here);
    for (const b of UI.byId("preview-side").children) b.setAttribute("aria-pressed", String((b.dataset.side === "on") === layout.state.side));
  }
  get book() {
    return UI.byId("preview-dialog").open && this.app.editor.layout.state.side ? UI.byId("preview-frame").contentDocument : null;
  }
  follow(id) {
    const node = this.book?.getElementById(id);
    if (!node) return;
    this.still = Date.now() + USER_SETTINGS.compareMs.still;
    node.scrollIntoView();
  }
  followPage(page) {
    const first = this.app.doc.blocks.find((b) => b.page === page && !b.hidden);
    if (first) this.follow(first.id);
  }
  onScroll() {
    if (Date.now() < this.still) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.track(), USER_SETTINGS.compareMs.track);
  }
  track() {
    const { book } = this;
    const { doc, editor } = this.app;
    if (!book || !doc) return;
    const edge = USER_SETTINGS.compareMs.edge;
    const now = doc.blocks.find((b) => { const n = !b.hidden && book.getElementById(b.id); return n && n.getBoundingClientRect().bottom > edge; });
    if (!now) return;
    if (now.page !== editor.page) editor.showPage(now.page);
    editor.pageView.mark(now.id);
  }
  close() {
    if (!UI.byId("preview-dialog").open) return;
    clearTimeout(this.timer);
    UI.byId("preview-dialog").close();
    this.arrange();
    UI.byId("preview-frame").onload = null;
    UI.byId("preview-frame").removeAttribute("srcdoc");
    document.body.classList.remove("previewing");
    this.app.renderSteps();
  }
  build(doc) {
    return this.app.exporter.build(doc, this.app.assets);
  }
  async preview() {
    const { app } = this;
    if (UI.byId("preview-dialog").open) return;
    app.showEdit();
    await app.activity.run(USER_SETTINGS.text.actBuild, async () => {
      await new Promise((r) => setTimeout(r, 0));
      const near = app.doc.blocks.find((b) => b.page >= app.editor.page && !b.hidden);
      const html = this.build(app.doc);
      const frame = UI.byId("preview-frame");
      frame.onload = () => {
        if (near) frame.contentDocument?.getElementById(near.id)?.scrollIntoView();
        frame.contentWindow.addEventListener("scroll", () => this.onScroll(), { passive: true });
        this.track();
      };
      frame.srcdoc = html;
      UI.byId("preview-dialog").show();
      this.arrange();
      if (app.editor.layout.state.side) app.editor.pageView.setZoom(1);
      document.body.classList.add("previewing");
      app.renderSteps();
    });
  }
  parts() {
    const level = Number(UI.byId("export-split").value);
    return level ? HtmlExporter.split(this.app.doc, level) : [{ ...this.app.doc, part: "" }];
  }
  open() {
    const t = USER_SETTINGS.text;
    const { doc } = this.app;
    const alts = doc.blocks.filter((b) => b.type === "figure" && !b.hidden && !b.alt).length;
    const doubt = new Set(WordPanel.collect(this.app).filter((e) => e.check).map((e) => e.s)).size;
    UI.byId("export-checks").replaceChildren(UI.el("li", "", alts ? t.altLeft(alts) : t.altDone), ...(doubt ? [UI.el("li", "", t.doubtLeft(doubt))] : []));
    this.renderSplit();
    UI.byId("export-dialog").showModal();
  }
  renderSplit() {
    UI.byId("export-count").textContent = USER_SETTINGS.text.splitCount(this.parts().length);
  }
  async export() {
    const t = USER_SETTINGS.text;
    UI.byId("export-dialog").close();
    const parts = this.parts();
    const clean = (s) => s.replace(/[\\/:*?"<>|\s　]+/g, "_").slice(0, 60);
    await this.app.activity.run(t.actBuild, async () => {
      for (const [i, p] of parts.entries()) {
        this.app.activity.step(t.actBuild, i, parts.length);
        await new Promise((r) => setTimeout(r, 0));
        const { part, ...doc } = p;
        const name = parts.length > 1 ? `${clean(this.app.doc.title)}_${String(i + 1).padStart(2, "0")}_${clean(part || "")}.html` : `${clean(doc.title)}.html`;
        const url = URL.createObjectURL(new Blob([this.build(doc)], { type: "text/html" }));
        const a = UI.el("a");
        a.href = url;
        a.download = name.replace(/_\.html$/, ".html");
        a.click();
        await new Promise((r) => setTimeout(r, 400));
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    });
    this.app.notice(t.exported(parts.length));
  }
  destroy() {
    clearTimeout(this.timer);
    this.splitter.destroy();
    for (const [node, name, fn] of this.bindings) node.removeEventListener(name, fn);
  }
}

// ===== START =====
document.addEventListener("DOMContentLoaded", () => {
  window.reflowApp = new App();
});
