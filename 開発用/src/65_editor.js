// ===== EDITOR =====
class Editor {
  constructor(app) {
    this.app = app;
    this.selected = null;
    this.picked = [];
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
    for (const [id, key] of [["all-ruby", "allRuby"], ["body-only", "bodyOnly"]]) on(UI.byId(id), "change", (e) => { this.commit(); this.app.update({ [key]: e.target.checked || undefined }); });
    on(UI.byId("style-bar"), "click", (e) => { const n = e.target.closest("button[data-to]"); if (n) this.setStyleType(n.dataset.to); });
    on(UI.byId("style-loose"), "change", (e) => this.setLoose(e.target.checked));
    const { layer } = this.pageView;
    on(layer, "pointerdown", (e) => this.pointerDown(e));
    on(layer, "pointermove", (e) => this.pointerMove(e));
    on(layer, "pointerup", (e) => this.pointerUp(e));
    const { list } = this.listView;
    const tools = UI.byId("list-tools");
    on(tools, "pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
    on(tools, "click", (e) => { const n = e.target.closest("button[data-act]"); if (n) this.act(n.dataset.act); });
    on(list, "pointerdown", (e) => { const n = e.target.closest(".shown"); if (n && e.button === 0 && e.pointerType !== "touch") { e.preventDefault(); this.write(n, e); } });
    on(list, "click", (e) => this.onClick(e));
    on(list, "focusin", (e) => { if (e.target.matches("textarea")) this.select(e.target.closest(".card").dataset.id, "list"); });
    for (const area of [document, UI.byId("pane-list"), UI.byId("pane-page")]) {
      on(area, "pointerdown", (e) => { this.pressed = e.target; });
      on(area, "click", (e) => { if (Editor.outside(e.target) && Editor.outside(this.pressed)) { this.setPicked([]); this.select(null, "list"); } });
    }
    on(list, "change", (e) => { if (e.target.matches("select.kind")) this.setType(e.target.closest(".card").dataset.id, e.target.value); else if (e.target.matches(".pick")) this.pick(e.target.closest(".card").dataset.id); else this.keep(e.target); });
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
    UI.byId("style-loose").checked = this.layout.state.loose;
    this.renderModes();
    this.showPage(this.doc.blocks.find((b) => this.seen(b))?.page || 0);
  }
  escape() {
    if (this.drawing) this.endDraw();
    this.sorter.cancel();
  }
  static outside(node) {
    return !node?.closest(".card, .splitter, #page-layer, #list-tools, #style-bar, dialog, button, a, input, select, label, summary");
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
    this.picked = [];
    this.endDraw();
    this.pageView.show(page);
    this.listView.show(page);
    this.renderModes();
  }
  renderPages() {
    this.renderModes();
    this.pageView.render();
  }
  renderModes() {
    UI.byId("all-ruby").checked = !!this.doc.allRuby;
    UI.byId("body-only").checked = !!this.doc.bodyOnly;
    UI.byId("btn-add-figure").disabled = !this.app.pdfData || !!this.doc.bodyOnly;
    this.renderStyle();
  }
  seen(b) {
    return BookDoc.seen(this.doc, b);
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
    const kind = Editor.isText(b) && !b.hidden ? Editor.kindSelect(b) : UI.el("span", "kind", b.role === "furniture" && b.hidden ? t.furniture : t.types[Editor.typeOf(b)]);
    card.append(head);
    if (b.hidden) {
      card.dataset.hidden = "";
      head.append(kind, UI.el("span", "peek", TextTool.shorten(Markup.plain(b.text || b.caption || b.inner || ""), 40)), Editor.button("show", "表示に戻す"));
      return card;
    }
    head.title = t.dragHint;
    const pick = UI.el("input", "pick");
    pick.type = "checkbox";
    pick.setAttribute("aria-label", t.pickLabel(no));
    head.append(pick, UI.el("span", "badge", String(no)), kind);
    if (b.type === "figure" && !b.alt) head.append(UI.el("span", "chip", t.altShort));
    head.append(...this.cardTools(b));
    const readings = !!this.doc.allRuby;
    card.classList.toggle("reading", readings);
    if (b.type === "figure") this.figureBody(card, b);
    else if (b.type === "table") this.tableBody(card, b);
    else card.append(Editor.pair(b, { name: "text" }, "文章"));
    if (readings) card.append(this.readings(b));
    return card;
  }
  static kindSelect(b) {
    const t = USER_SETTINGS.text;
    const n = UI.el("select", "kind");
    n.setAttribute("aria-label", t.kindLabel);
    n.title = t.kindHint;
    n.append(...USER_SETTINGS.editor.textTypes.map((k) => { const o = UI.el("option", "", t.types[k]); o.value = k; return o; }));
    n.value = Editor.typeOf(b);
    return n;
  }
  cardTools(b) {
    const t = USER_SETTINGS.text;
    const { here, at } = this.neighbors(b);
    const off = { up: at === 0, down: at === here.length - 1, merge: !Editor.isText(b) || !Editor.isText(here[at - 1]), box: !!this.doc.bodyOnly };
    const box = UI.el("span", "card-tools");
    const moves = UI.el("span", "card-moves");
    const grip = UI.el("span", "grip");
    grip.setAttribute("aria-hidden", "true");
    for (const [act, [text, title]] of Object.entries(t.cardMoves)) {
      const n = Editor.button(act, text, title);
      n.disabled = off[act];
      moves.append(n);
    }
    moves.append(grip);
    for (const [act, [text, title]] of Object.entries(t.cardTools)) {
      const n = Editor.button(act, act === "box" && b.box ? t.boxOut : text, title);
      n.disabled = !!off[act];
      if (act === "box") n.setAttribute("aria-pressed", String(!!b.box));
      box.append(n);
      const above = act === "box" && b.box && this.above(b)?.box;
      if (above) box.prepend(Editor.button("box-edge", ...(above === b.box ? t.boxCut : t.boxJoin)));
    }
    return [box, moves];
  }
  above(b) {
    const shown = this.doc.blocks.filter((x) => this.seen(x));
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
    const here = this.blocksOn(b.page).filter((x) => this.seen(x));
    return { here, at: here.indexOf(b) };
  }
  renderTools() {
    const t = USER_SETTINGS.text;
    const live = this.block && this.seen(this.block) ? this.block : null;
    const bar = UI.byId("list-tools");
    const group = this.picked.length > 0;
    const kind = !live || Editor.isText(live) ? "text" : live.type;
    for (const n of bar.querySelectorAll("[data-for]")) n.hidden = n.dataset.for !== (group ? "group" : kind);
    for (const n of bar.querySelectorAll("button")) n.disabled = !live && !group;
    if (group) {
      const { here } = this.neighbors({ page: this.page });
      const at = here.findIndex((b) => b.id === this.picked[0]);
      const end = at + this.picked.length;
      UI.byId("group-note").textContent = t.pickedNote(at + 1, end);
      bar.querySelector('[data-act="group-up"]').disabled = at === 0;
      bar.querySelector('[data-act="group-down"]').disabled = end === here.length;
    }
    if (!this.app.pdfData) for (const n of bar.querySelectorAll('[data-act="recut"], [data-act="whole"], [data-act="to-image"]')) n.disabled = true;
    if (live?.type === "figure") bar.querySelector('[data-act="whole"]').textContent = live.whole ? t.cutBare : t.cutWhole;
    this.renderStyle();
  }
  // GROUP
  static runOf(ids, order) {
    const at = ids.map((id) => order.indexOf(id)).sort((a, b) => a - b);
    return at.length && at[0] >= 0 && at.every((n, i) => !i || n === at[i - 1] + 1) ? at.map((n) => order[n]) : [];
  }
  setPicked(ids) {
    if (!ids.length && !this.picked.length) return;
    this.picked = ids;
    this.listView.markPicked();
    this.renderTools();
  }
  pick(id) {
    const order = this.listView.order();
    const next = this.picked.includes(id) ? this.picked.filter((x) => x !== id) : [...this.picked, id];
    this.setPicked(Editor.runOf(next, order));
  }
  pickTo(id) {
    const order = this.listView.order();
    const at = order.indexOf(id);
    const [first, last] = this.picked.length ? [order.indexOf(this.picked[0]), order.indexOf(this.picked.at(-1))] : [order.indexOf(this.selected), order.indexOf(this.selected)];
    this.setPicked(first < 0 ? [id] : order.slice(Math.min(first, at), Math.max(last, at) + 1));
  }
  groupOf(id) {
    return this.picked.includes(id) ? this.picked : [id];
  }
  // STYLE
  setLoose(loose) {
    this.layout.set({ loose });
    UI.byId("style-loose").checked = loose;
    this.renderStyle();
  }
  get likeBlocks() {
    const { block } = this;
    return block?.style ? this.doc.blocks.filter((b) => !b.hidden && Editor.isText(b) && BookDoc.sameStyle(b.style, block.style, this.layout.state.loose)) : [];
  }
  renderStyle() {
    const t = USER_SETTINGS.text;
    const { block } = this;
    const text = Editor.isText(block);
    const like = this.likeBlocks;
    const s = text && block.style;
    UI.byId("style-name").textContent = s ? t.styleName(s) : text ? t.styleNone : t.styleHint;
    UI.byId("style-name").title = UI.byId("style-name").textContent;
    UI.byId("style-name").classList.toggle("muted", !s);
    UI.byId("style-count").textContent = s ? t.styleCount(like.length) : "";
    const kinds = new Set(like.map(Editor.typeOf));
    for (const n of UI.byId("style-bar").querySelectorAll("button[data-to]")) {
      n.disabled = !like.length;
      n.setAttribute("aria-pressed", String(kinds.size === 1 && kinds.has(n.dataset.to)));
    }
  }
  setStyleType(to) {
    this.commit();
    this.setTypes(this.likeBlocks, to);
  }
  setTypes(list, to) {
    const like = new Set(list);
    const kind = (b) => (to === "auto" ? b.auto : to);
    if (!like.size) return;
    this.app.update({ blocks: this.doc.blocks.map((b) => (like.has(b) && kind(b) ? { ...b, level: undefined, ...Editor.typeChange(kind(b)) } : b)) }, { id: this.selected });
    this.app.notice(to === "auto" ? USER_SETTINGS.text.styleBack(like.size) : USER_SETTINGS.text.styleDone(like.size, USER_SETTINGS.text.types[to]), false, true);
  }
  static typeChange(v) {
    return /^heading/.test(v) ? { type: "heading", level: Number(v.slice(-1)) } : { type: v };
  }
  readings(b) {
    const box = UI.el("div", "tokens");
    const add = (text, field, row, col) => {
      if (!text) return;
      const line = UI.el("p");
      const chars = Markup.parse(text).flatMap((r) => r.t.split("").map(() => r));
      const dress = (run, node) => {
        if (!run?.b && !run?.sup) return node;
        const n = UI.el(run.sup ? "sup" : "b");
        n.append(node);
        return n;
      };
      for (const k of this.app.maker.tokens(Markup.parse(text), this.doc.words, this.app.maker.bookOf(this.doc))) {
        if (k.sup || (!TextTool.hasKanji(k.s) && !k.r)) {
          for (let i = k.start; i < k.end;) {
            let z = i;
            while (z < k.end && chars[z] === chars[i]) z++;
            line.append(dress(chars[i], k.s.slice(i - k.start, z - k.start)));
            i = z;
          }
          continue;
        }
        const btn = UI.el("button", "token");
        btn.type = "button";
        btn.dataset.act = "token";
        btn.dataset.src = k.src || "";
        Object.assign(btn.dataset, { s: k.s, r: k.r || "", start: k.start, end: k.end, field, row: row ?? "", col: col ?? "" });
        const parts = [{ t: k.s, r: {} }];
        if (k.r) TextTool.placeRuby(parts, k.r);
        for (const x of parts[0].full || [{ t: k.s, r: k.r || USER_SETTINGS.text.unread }]) {
          if (!x.r) { btn.append(x.t); continue; }
          const ruby = UI.el("ruby", "", x.t);
          ruby.append(UI.el("rt", "", x.r));
          btn.append(ruby);
        }
        line.append(dress(chars[k.start], btn));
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
    this.renderModes();
    if (focus?.quiet) this.listView.sync(focus.quiet); else this.listView.refresh(focus);
  }
  select(id, from) {
    this.cursor = id || this.selected || this.cursor;
    if (this.selected === id && from !== "page") return;
    this.commit();
    if (id && !this.picked.includes(id)) this.setPicked([]);
    this.selected = id;
    this.listView.mark(id);
    if (from === "page") this.listView.reveal(id);
    this.renderTools();
    this.pageView.mark(id);
    if (from !== "page") this.pageView.reveal();
  }
  // CHANGES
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
  setType(id, v) {
    this.commit();
    this.app.updateBlock(id, { level: undefined, ...Editor.typeChange(v) });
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
  // KEYBOARD
  static typed(node) {
    return node.tagName === "INPUT" && node.type !== "checkbox";
  }
  onKey(e) {
    if (e.isComposing || !this.doc || this.app.activity.busy || UI.byId("view-edit").hidden || [...UI.docs].some((d) => d.querySelector("dialog[open]"))) return;
    const run = (job) => { e.preventDefault(); job(); };
    const { keys } = USER_SETTINGS;
    const ctrl = e.ctrlKey || e.metaKey;
    const area = e.target.matches?.(".card textarea") ? e.target : null;
    const free = !area && !Editor.typed(e.target) && e.target.tagName !== "SELECT";
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    const some = this.block || this.picked.length;
    if (e.key === "Escape") {
      if (this.drawing || this.sorter.id) return;
      area?.blur();
      this.setPicked([]);
      this.select(null, "list");
    } else if (ctrl && !e.altKey) {
      if (keys.app[e.code] && !e.shiftKey) run(() => { this.commit(); UI.byId(keys.app[e.code]).click(); });
      else if (e.key.toLowerCase() === "b" && some) run(() => this.press("bold"));
      else if (e.key.toLowerCase() === "a" && free) run(() => this.setRange(this.listView.order()));
    } else if (e.altKey && !ctrl) {
      if (e.shiftKey) { if (step) run(() => this.stepTo(step, true)); return; }
      const turn = { PageUp: -1, PageDown: 1 }[e.key];
      if (turn) run(() => { if (this.clamp(this.page + turn) !== this.page) this.showPage(this.page + turn); });
      else if (some && keys.block[e.code]) run(() => this.setKinds(keys.block[e.code]));
      else if (some && keys.alt[e.code]) run(() => this.press(keys.alt[e.code]));
    } else if (area) {
      if (e.key !== "Enter" || area.selectionStart !== area.selectionEnd) return;
      const pos = Markup.breakAt(area.value, area.selectionStart);
      if (pos !== area.selectionStart) area.setSelectionRange(pos, pos);
    } else if (free && step) run(() => this.stepTo(step, e.shiftKey));
    else if (free && e.key === "Delete" && some) run(() => this.press("hide"));
    else if (e.key === "Enter" && this.block && !e.target.closest?.("button, a, input, select, summary")) run(() => this.listView.cardOf(this.selected)?.querySelector("textarea")?.focus());
  }
  press(name) {
    if (this.picked.length > 1 && !USER_SETTINGS.keys.many.includes(name)) return;
    const block = this.block || this.doc.blocks.find((b) => b.id === this.picked[0]);
    const btn = this.listView.cardOf(block?.id)?.querySelector(`.card-head [data-act="${name}"]`);
    if (/^(merge|box|box-edge)$/.test(name) && (!btn || btn.disabled)) return;
    if (!this.block) this.selected = block.id;
    this.act(name);
  }
  stepTo(step, extend) {
    const order = this.listView.order();
    if (!order.length) return;
    const from = order.indexOf(this.picked.includes(this.cursor) ? this.cursor : this.selected || this.picked.at(step > 0 ? -1 : 0));
    const seen = order.includes(this.cursor) ? order.indexOf(this.cursor) : this.listView.firstSeen();
    const at = from < 0 ? seen : Math.min(order.length - 1, Math.max(0, from + step));
    if (extend) {
      const ends = [this.picked[0], this.picked.at(-1)];
      if (!this.picked.length) this.anchor = order[from < 0 ? at : from];
      else if (!ends.includes(this.anchor) || !ends.includes(this.cursor)) this.anchor = step > 0 ? ends[0] : ends[1];
      const start = order.indexOf(this.anchor);
      this.setPicked(order.slice(Math.min(start, at), Math.max(start, at) + 1));
    } else {
      this.setPicked([]);
      this.select(order[at], "list");
    }
    this.cursor = order[at];
    const card = this.listView.cardOf(this.cursor);
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "nearest" });
  }
  setRange(ids) {
    this.setPicked(ids);
    this.anchor = ids[0];
    this.cursor = ids.at(-1);
  }
  setKinds(to) {
    this.commit();
    const ids = this.picked.length ? this.picked : [this.selected];
    this.app.update({ blocks: this.doc.blocks.map((b) => (ids.includes(b.id) && Editor.isText(b) ? { ...b, level: undefined, ...Editor.typeChange(to) } : b)) }, { id: this.selected });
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
    const shown = this.doc.blocks.filter((x) => this.seen(x));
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
  moveBlocks(ids, beforeId) {
    const group = this.doc.blocks.filter((b) => ids.includes(b.id));
    const list = this.doc.blocks.filter((b) => !group.includes(b));
    const near = (x) => x.page === group[0].page && this.seen(x);
    const at = beforeId ? list.findIndex((x) => x.id === beforeId) : list.reduce((n, x, i) => (x.page === group[0].page && !x.hidden ? i + 1 : n), 0);
    const boxes = Editor.boxesOf(group, list.slice(0, at).findLast(near), list.slice(at).find(near), list);
    list.splice(at, 0, ...group.map((b, i) => ({ ...b, box: boxes[i] })));
    this.app.update({ blocks: list }, { id: ids[0] });
  }
  static boxesOf(group, prev, next, others) {
    if (prev?.box && prev.box === next?.box) return group.map(() => prev.box);
    return group.map((b, i) => {
      if (!b.box) return undefined;
      if (group.length > 1 && !others.some((x) => x.box === b.box)) return b.box;
      const before = prev?.box === b.box && group.slice(0, i).every((x) => x.box === b.box);
      const after = next?.box === b.box && group.slice(i).every((x) => x.box === b.box);
      return before || after ? b.box : undefined;
    });
  }
  onClick(e) {
    const btn = e.target.closest("button[data-act]");
    const card = e.target.closest(".card");
    if (!card) return;
    const b = this.doc.blocks.find((x) => x.id === card.dataset.id);
    if (e.shiftKey && !btn && this.seen(b) && e.target.closest(".card-head")) { e.preventDefault(); this.pickTo(b.id); return; }
    if (e.target.matches(".pick")) return;
    if (btn?.dataset.act === "token") this.openToken(b, btn);
    else if (btn?.dataset.act === "show") { this.selected = b.id; this.app.updateBlock(b.id, { hidden: undefined, role: undefined }); }
    else this.select(card.dataset.id, "list");
    if (btn?.closest(".card-tools, .card-moves")) this.act(btn.dataset.act);
  }
  act(name) {
    const area = this.listView.cardOf(this.selected)?.querySelector('textarea[name="text"]');
    const from = area?.selectionStart;
    const to = area?.selectionEnd;
    this.commit();
    if (name === "group-off") { this.setPicked([]); return; }
    const move = /(up|down)$/.exec(name)?.[0];
    const b = (/^group/.test(name) || (move && !this.block) ? null : this.block) || this.doc.blocks.find((x) => x.id === this.picked[0]);
    if (!b) return;
    const { here, at } = this.neighbors(b);
    if (at < 0) return;
    if (move) {
      const ids = this.groupOf(b.id);
      const first = here.findIndex((x) => x.id === ids[0]);
      const last = first + ids.length - 1;
      if (move === "up" ? first < 1 : last > here.length - 2) return;
      this.listView.hold = b.id;
      this.moveBlocks(ids, move === "up" ? here[first - 1].id : here[last + 2]?.id);
      this.listView.cardOf(b.id)?.focus({ preventScroll: true });
      return;
    }
    if (name === "bold" && !Editor.isText(b)) return;
    const acts = {
      hide: () => { const ids = this.groupOf(b.id); this.cursor = here[here.findIndex((x) => x.id === ids.at(-1)) + 1]?.id; this.selected = null; this.app.update({ blocks: this.doc.blocks.map((x) => (ids.includes(x.id) ? { ...x, hidden: true } : x)) }); this.app.notice(USER_SETTINGS.text.hid(ids.length), false, true); },
      split: () => this.split(b, from),
      merge: () => this.merge(b, here[at - 1]),
      bold: () => this.wrap(b, from, to, "bold"),
      ruby: () => this.wrap(b, from, to, "ruby"),
      box: () => this.setBox(b, !b.box),
      "box-edge": () => this.setBoxEdge(b, this.above(b).box),
      recut: () => this.startDraw(b.id),
      whole: () => this.setWhole(b),
      "to-image": () => this.tableToImage(b),
      "head-row": () => this.app.updateBlock(b.id, { rows: b.rows.map((r, i) => (i ? r : r.map((c) => ({ ...c, h: !b.rows[0].every((x) => x.h) })))) })
    };
    acts[name]?.();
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
    } else {
      const made = Markup.toggleBold(s, from, to);
      if (!made) { this.need(kind); return; }
      ({ text } = made);
      shift = made.from - from;
      size = made.to - made.from;
    }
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
    const { asset, whole } = await this.addAsset(r, { own: this.doc.blocks.find((b) => b.id === id), drawn: true });
    if (id) this.app.updateBlock(id, { asset, whole, regions: [r] });
    else {
      const fresh = this.app.nextId();
      this.insert({ id: fresh, type: "figure", page: r.p, regions: [r], asset, whole });
      this.select(fresh, "page");
    }
  }
  async addAsset(r, how) {
    const asset = `u${Date.now().toString(36)}`;
    const made = await this.app.cutter.make(this.doc.source.from + r.p, r, { blocks: this.doc.blocks, ...how });
    this.app.assets.set(asset, made.image);
    return { asset, whole: made.whole || undefined };
  }
  async setWhole(b) {
    this.app.updateBlock(b.id, await this.addAsset(b.regions[0], { own: b, whole: !b.whole }));
  }
  async tableToImage(b) {
    const { asset } = await this.addAsset(b.regions[0], { own: b, whole: true });
    this.app.updateBlock(b.id, { type: "figure", asset, whole: true, rows: undefined, inner: b.rows.flat().map((c) => Markup.plain(c.t)).filter(Boolean).join(" ") });
  }
  destroy() {
    this.sorter.destroy();
    this.splitter.destroy();
    for (const x of [...this.pops, this.pageView, this.listView]) x.destroy();
    for (const [node, name, fn] of this.bindings) node.removeEventListener(name, fn);
  }
}

// ===== STYLE PANEL =====
class StylePanel {
  constructor(app) {
    this.app = app;
    this.dialog = UI.byId("style-dialog");
    this.bindings = [];
    const on = (node, name, fn) => { node.addEventListener(name, fn); this.bindings.push([node, name, fn]); };
    on(UI.byId("btn-styles"), "click", (e) => this.open(e.currentTarget.ownerDocument));
    on(UI.byId("list-loose"), "change", (e) => { app.editor.setLoose(e.target.checked); this.refresh(); });
    on(UI.byId("style-body"), "change", (e) => this.change(e.target));
    on(UI.byId("style-body"), "click", (e) => this.jump(e));
  }
  open(doc) {
    this.app.editor.commit();
    doc.body.append(this.dialog);
    this.dialog.showModal();
    this.refresh();
  }
  collect() {
    const { loose } = this.app.editor.layout.state;
    const rows = [];
    for (const b of this.app.doc.blocks) {
      if (b.hidden || !b.style || !Editor.isText(b)) continue;
      const row = rows.find((r) => BookDoc.sameStyle(r.style, b.style, loose));
      if (row) row.blocks.push(b); else rows.push({ style: b.style, blocks: [b] });
    }
    for (const r of rows) r.chars = r.blocks.reduce((n, b) => n + Markup.plain(b.text).length, 0);
    const all = rows.reduce((n, r) => n + r.chars, 0);
    const weight = (r) => r.chars * r.style.size ** 2;
    const most = rows.reduce((a, r) => (!a || weight(r) > weight(a) ? r : a), null);
    for (const r of rows) Object.assign(r, { share: all ? r.chars / all : 0, most: r === most });
    return rows.sort((a, b) => b.style.size - a.style.size || b.blocks.length - a.blocks.length);
  }
  refresh() {
    if (!this.dialog.open) return;
    const t = USER_SETTINGS.text;
    const { loose } = this.app.editor.layout.state;
    const top = this.dialog.querySelector(".word-scroll").scrollTop;
    const at = this.dialog.ownerDocument.activeElement?.closest("select[data-row]")?.dataset.row;
    this.rows = this.collect();
    UI.byId("list-loose").checked = loose;
    UI.byId("style-total").textContent = t.styleTotal(this.rows.length);
    UI.byId("style-body").replaceChildren(...this.rows.map((r, i) => this.row(r, i, loose)));
    UI.byId("style-none").hidden = this.rows.length > 0;
    this.dialog.querySelector(".word-scroll").scrollTop = top;
    if (at !== undefined) this.dialog.querySelector(`select[data-row="${at}"]`)?.focus();
  }
  row({ style, blocks, share, most }, i, loose) {
    const t = USER_SETTINGS.text;
    const { textTypes, styleExample } = USER_SETTINGS.editor;
    const kinds = textTypes.map((k) => [k, blocks.filter((b) => BookDoc.kindOf(b) === k).length]).filter(([, n]) => n);
    const known = blocks.filter((b) => b.auto);
    const hand = known.filter((b) => b.auto !== BookDoc.kindOf(b)).length;
    const judge = known.length < blocks.length && !hand ? "none" : !hand ? "auto" : hand === blocks.length ? "hand" : "part";
    const name = UI.el("td", "style-cell");
    name.append(UI.el("b", "", style.font), UI.el("span", "muted", t.styleSpec(style, loose)));
    if (most) name.firstChild.append(" ", UI.el("span", "most", t.styleMost));
    name.lastChild.append(`　${t.styleShare(share)}`);
    const example = UI.el("td", "example");
    const link = UI.el("button", "link", TextTool.shorten(Markup.plain(blocks[0].text).replace(/\n/g, " "), styleExample));
    link.type = "button";
    link.dataset.id = blocks[0].id;
    link.title = t.styleJump;
    example.append(link);
    const select = UI.el("select");
    select.dataset.row = i;
    select.setAttribute("aria-label", t.styleSelect(style.font, style.size));
    const option = (value, text, off) => { const o = UI.el("option", "", text); o.value = value; o.disabled = !!off; return o; };
    if (kinds.length > 1) select.append(option("", t.styleMixed, true));
    select.append(...textTypes.map((k) => option(k, t.types[k])), option("auto", t.styleAuto, !hand));
    select.value = kinds.length > 1 ? "" : kinds[0][0];
    const now = UI.el("td", "style-now");
    now.append(select);
    if (kinds.length > 1) now.append(UI.el("span", "muted", kinds.map(([k, n]) => `${t.types[k]} ${n}`).join("、")));
    const mark = UI.el("td");
    mark.append(UI.el("span", `judge ${judge}`, t.judge[judge](hand)));
    const tr = UI.el("tr");
    tr.append(name, example, UI.el("td", "num", String(blocks.length)), now, mark);
    return tr;
  }
  change(select) {
    const row = this.rows[Number(select.dataset.row)];
    if (row && select.value) this.app.editor.setTypes(row.blocks, select.value);
  }
  jump(e) {
    const btn = e.target.closest("button[data-id]");
    const b = btn && this.app.doc.blocks.find((x) => x.id === btn.dataset.id);
    if (!b) return;
    this.dialog.close();
    this.app.editor.showPage(b.page);
    this.app.editor.select(b.id, "page");
    this.app.editor.pageView.reveal();
  }
  destroy() {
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
    on(UI.byId("btn-words"), "click", () => { UI.byId("word-new-note").textContent = USER_SETTINGS.text.wordHint; if (this.added) UI.byId("word-filter").value = "check"; this.added = false; this.dialog.showModal(); this.refresh(); });
    on(UI.byId("word-filter"), "change", () => this.render());
    on(UI.byId("word-search"), "input", () => this.render());
    on(UI.byId("word-body"), "change", (e) => this.change(e));
    on(UI.byId("word-add"), "submit", (e) => this.add(e));
    on(UI.byId("word-body"), "click", (e) => this.jump(e));
  }
  static collect(app) {
    const map = new Map();
    const { doc, maker } = app;
    for (const b of doc.blocks) {
      if (!BookDoc.seen(doc, b)) continue;
      for (const text of BookDoc.texts(b)) {
        const plain = Markup.plain(text);
        for (const k of maker.tokens(Markup.parse(text), doc.words, maker.bookOf(doc))) {
          if (!TextTool.hasKanji(k.s) || /^名詞-数/.test(k.pos) || (k.sup && k.s === USER_SETTINGS.termMark)) continue;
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
  add(e) {
    e.preventDefault();
    const t = USER_SETTINGS.text;
    const [word, reading] = ["word-new", "word-new-reading"].map((id) => UI.byId(id));
    const s = word.value.replace(/[\s　]/g, "");
    const r = TextTool.hiragana(reading.value.replace(/[\s　《》｜]/g, ""));
    if (!TextTool.hasKanji(s) || !/^[ぁ-ゖー]+$/.test(r)) { UI.byId("word-new-note").textContent = t.wordNeed; return; }
    this.added = true;
    UI.byId("word-filter").value = "fixed";
    UI.byId("word-search").value = "";
    this.app.update({ words: { ...this.app.doc.words, [s]: r } });
    const n = this.items.filter((x) => x.s === s).reduce((sum, x) => sum + x.n, 0);
    UI.byId("word-new-note").textContent = n ? t.wordAdded(s, r, n) : t.wordUnused(s);
    word.value = reading.value = "";
    word.focus();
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
    const first = this.app.doc.blocks.find((b) => b.page === page && BookDoc.seen(this.app.doc, b));
    if (first) this.follow(first.id);
  }
  onScroll() {
    if (Date.now() < this.still) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.track(), USER_SETTINGS.compareMs.track);
  }
  topBlock(book) {
    const { doc } = this.app;
    return doc.blocks.find((b) => { const n = BookDoc.seen(doc, b) && book?.getElementById(b.id); return n && n.getBoundingClientRect().bottom > USER_SETTINGS.compareMs.edge; });
  }
  track() {
    const { book } = this;
    const { doc, editor } = this.app;
    if (!book || !doc) return;
    const now = this.topBlock(book);
    if (!now) return;
    if (now.page !== editor.page) editor.showPage(now.page);
    editor.pageView.mark(now.id);
  }
  close() {
    if (!UI.byId("preview-dialog").open) return;
    clearTimeout(this.timer);
    const now = this.topBlock(UI.byId("preview-frame").contentDocument);
    UI.byId("preview-dialog").close();
    this.arrange();
    UI.byId("preview-frame").onload = null;
    UI.byId("preview-frame").removeAttribute("srcdoc");
    document.body.classList.remove("previewing");
    this.app.renderSteps();
    if (!now || !this.entry || now.id === this.entry) return;
    const { editor } = this.app;
    if (now.page !== editor.page) editor.showPage(now.page);
    editor.select(now.id, "page");
  }
  build(doc) {
    return this.app.exporter.build(doc, this.app.assets);
  }
  async preview() {
    const { app } = this;
    if (UI.byId("preview-dialog").open) return;
    app.notice("");
    app.showEdit();
    await app.activity.run(USER_SETTINGS.text.actBuild, async () => {
      await new Promise((r) => setTimeout(r, 0));
      const { block } = app.editor;
      const near = block && BookDoc.seen(app.doc, block) ? block : app.doc.blocks.find((b) => b.page >= app.editor.page && BookDoc.seen(app.doc, b));
      this.entry = null;
      const html = this.build(app.doc);
      const frame = UI.byId("preview-frame");
      frame.onload = () => {
        if (near) frame.contentDocument?.getElementById(near.id)?.scrollIntoView();
        this.entry = this.topBlock(frame.contentDocument)?.id;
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
    const alts = doc.blocks.filter((b) => b.type === "figure" && BookDoc.seen(doc, b) && !b.alt);
    const doubt = WordPanel.collect(this.app).filter((e) => e.check).length;
    const row = (text, name, go) => {
      const li = UI.el("li");
      const btn = UI.el("button", "small", name);
      btn.type = "button";
      btn.addEventListener("click", () => { UI.byId("export-dialog").close(); this.close(); go(); });
      li.append(UI.el("span", "", text), btn);
      return li;
    };
    const { editor } = this.app;
    const rows = [
      ...(alts.length ? [row(t.altLeft(alts.length), t.altOpen, () => { editor.showPage(alts[0].page); editor.select(alts[0].id, "page"); })] : []),
      ...(doubt ? [row(t.doubtLeft(doubt), t.doubtOpen, () => UI.byId("btn-words").click())] : [])
    ];
    UI.byId("export-checks").replaceChildren(...(alts.length ? [] : [UI.el("li", "", t.altDone)]), ...rows, ...(rows.length ? [UI.el("li", "muted", t.checkNote)] : []));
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
