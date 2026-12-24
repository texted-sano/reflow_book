// ===== PANE LAYOUT =====
class PaneLayout {
  constructor() {
    this.state = { main: 0.5, page: "", list: "", pageAt: 0.5, listAt: 0.5, whole: false };
    try { Object.assign(this.state, JSON.parse(localStorage.getItem(USER_SETTINGS.layoutView.key)) || {}); } catch {}
  }
  set(change) {
    Object.assign(this.state, change);
    try { localStorage.setItem(USER_SETTINGS.layoutView.key, JSON.stringify(this.state)); } catch {}
  }
}

// ===== SPLITTER =====
class Splitter {
  constructor(handle, { box, across, value, change }) {
    this.handle = handle;
    this.box = box;
    this.across = across;
    this.value = value;
    this.change = change;
    this.bindings = [];
    const on = (name, fn) => { handle.addEventListener(name, fn); this.bindings.push([name, fn]); };
    on("pointerdown", (e) => { e.preventDefault(); handle.setPointerCapture(e.pointerId); handle.classList.add("active"); });
    on("pointermove", (e) => { if (handle.hasPointerCapture(e.pointerId)) this.follow(e); });
    on("lostpointercapture", () => handle.classList.remove("active"));
    on("dblclick", () => this.move(0.5));
    on("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (step) { e.preventDefault(); this.move(this.value() + step * USER_SETTINGS.layoutView.step); }
    });
    this.show();
  }
  follow(e) {
    const r = this.box.getBoundingClientRect();
    this.move(this.across() ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height);
  }
  move(v) {
    const { min } = USER_SETTINGS.layoutView;
    this.change(Math.min(1 - min, Math.max(min, v)));
    this.show();
  }
  show() {
    const v = this.value();
    this.box.style.setProperty("--first", `${(v * 100).toFixed(2)}fr`);
    this.box.style.setProperty("--second", `${((1 - v) * 100).toFixed(2)}fr`);
    this.handle.setAttribute("aria-valuenow", String(Math.round(v * 100)));
    this.handle.setAttribute("aria-orientation", this.across() ? "vertical" : "horizontal");
  }
  destroy() {
    for (const [name, fn] of this.bindings) this.handle.removeEventListener(name, fn);
  }
}

// ===== SPLIT PANE =====
class SplitPane {
  constructor(side, layout, views, opened) {
    this.side = side;
    this.layout = layout;
    this.views = views;
    this.opened = opened;
    this.box = UI.byId(`${side}-views`);
    this.seg = UI.byId(`${side}-split`);
    this.handle = UI.el("div", "splitter");
    this.handle.tabIndex = 0;
    this.handle.setAttribute("role", "separator");
    this.handle.title = USER_SETTINGS.text.splitterTitle;
    this.box.append(views[0].root, this.handle, views[1].root);
    this.splitter = new Splitter(this.handle, { box: this.box, across: () => this.mode === "cols", value: () => layout.state[`${side}At`], change: (v) => layout.set({ [`${side}At`]: v }) });
    this.pick = (e) => { const b = e.target.closest("button"); if (b) this.set(b.dataset.mode); };
    this.seg.addEventListener("click", this.pick);
    this.render();
  }
  get mode() {
    return this.layout.state[this.side];
  }
  set(mode) {
    const fresh = !this.mode && mode;
    this.layout.set({ [this.side]: mode });
    this.render();
    if (fresh) this.opened(this.views[1]);
  }
  render() {
    this.box.dataset.mode = this.mode;
    this.handle.hidden = this.views[1].root.hidden = !this.mode;
    for (const b of this.seg.children) b.setAttribute("aria-pressed", String(b.dataset.mode === this.mode));
    this.splitter.show();
  }
  destroy() {
    this.seg.removeEventListener("click", this.pick);
    this.splitter.destroy();
  }
}

// ===== PAGE CHOICE =====
class PageBar {
  constructor(id, index, change) {
    const t = USER_SETTINGS.text;
    this.root = UI.el("div", "view-bar");
    this.prev = UI.el("button", "mini", "←");
    this.next = UI.el("button", "mini", "→");
    this.select = UI.el("select", "compact");
    this.prev.type = this.next.type = "button";
    this.prev.setAttribute("aria-label", t.prevPage);
    this.next.setAttribute("aria-label", t.nextPage);
    this.select.setAttribute("aria-label", t.choosePage);
    if (!index) for (const k of ["prev", "next", "select"]) this[k].id = `${id}-${k}`;
    this.root.append(this.prev, this.select, this.next);
    this.bindings = [[this.prev, "click", () => change(this.page - 1)], [this.next, "click", () => change(this.page + 1)], [this.select, "change", () => change(Number(this.select.value))]];
    for (const [node, name, fn] of this.bindings) node.addEventListener(name, fn);
  }
  show(doc, page) {
    const n = BookDoc.pageCount(doc);
    this.page = page;
    this.select.replaceChildren(...Array.from({ length: n }, (_, i) => {
      const o = UI.el("option", "", USER_SETTINGS.text.pageOf(i + 1, n, BookDoc.pageLabel(doc, i)));
      o.value = i;
      return o;
    }));
    this.select.value = page;
    this.prev.disabled = page === 0;
    this.next.disabled = page === n - 1;
  }
  destroy() {
    for (const [node, name, fn] of this.bindings) node.removeEventListener(name, fn);
  }
}

// ===== PAGE VIEW =====
class PageView {
  constructor(editor, index) {
    this.editor = editor;
    this.index = index;
    this.page = 0;
    this.root = UI.el("div", "view");
    this.bar = new PageBar("page", index, (p) => editor.showPage(p, index));
    this.pane = UI.el("div", "page-pane");
    this.frame = UI.el("div", "page-frame");
    this.canvas = UI.el("canvas");
    this.layer = UI.el("div", "page-layer");
    this.none = UI.el("div", "page-none");
    const open = UI.el("button", "", USER_SETTINGS.text.openPdf);
    open.type = "button";
    open.dataset.linkPdf = "";
    this.none.append(UI.el("p", "", USER_SETTINGS.text.noPdf), open);
    if (!index) { this.pane.id = "page-pane"; this.canvas.id = "page-canvas"; this.layer.id = "page-layer"; }
    this.frame.append(this.canvas, this.layer);
    this.pane.append(this.frame, this.none);
    this.root.append(this.bar.root, this.pane);
    this.sizer = new ResizeObserver(() => { clearTimeout(this.timer); this.timer = setTimeout(() => this.render(), USER_SETTINGS.editor.resizeMs); });
    this.sizer.observe(this.pane);
  }
  get visible() {
    return !this.root.hidden;
  }
  show(page) {
    this.page = page;
    this.bar.show(this.editor.doc, page);
    this.render();
    this.pane.scrollTop = 0;
  }
  async render() {
    const { app, doc } = this.editor;
    if (!doc || !this.visible || !this.pane.clientWidth) return;
    const has = !!app.pdfData && !!app.reader.doc;
    this.frame.hidden = !has;
    this.none.hidden = has;
    if (!has) return;
    const n = doc.source.from + this.page;
    if (n > app.reader.doc.numPages) return;
    const cfg = USER_SETTINGS.editor;
    const turn = (this.turn = (this.turn || 0) + 1);
    const base = (await app.reader.doc.getPage(n)).getViewport({ scale: 1 });
    if (turn !== this.turn) return;
    const wide = (this.pane.clientWidth - cfg.pagePad * 2) / base.width;
    const tall = (this.pane.clientHeight - cfg.pagePad * 2) / base.height;
    const fit = Math.max(cfg.pageScaleMin, Math.min(cfg.pageScaleMax, this.editor.layout.state.whole ? Math.min(wide, tall) : wide));
    this.frame.style.width = `${Math.floor(base.width * fit)}px`;
    this.frame.style.height = `${Math.floor(base.height * fit)}px`;
    this.renderLayer();
    const work = document.createElement("canvas");
    await app.reader.renderTo(work, n, fit * (window.devicePixelRatio || 1));
    if (turn !== this.turn) return;
    this.canvas.width = work.width;
    this.canvas.height = work.height;
    this.canvas.getContext("2d").drawImage(work, 0, 0);
  }
  renderLayer() {
    let order = 0;
    this.layer.replaceChildren(...this.editor.blocksOn(this.page).flatMap((b) => {
      const no = b.hidden ? "" : ++order;
      return b.regions.filter((r) => r.p === this.page).map((r) => {
        const d = UI.el("div", "region");
        d.dataset.id = b.id;
        d.dataset.type = b.hidden ? "hidden" : b.type;
        d.classList.toggle("on", b.id === this.editor.selected);
        d.style.cssText = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%`;
        if (no) d.append(UI.el("span", "", String(no)));
        return d;
      });
    }));
  }
  mark(id) {
    for (const n of this.layer.children) n.classList.toggle("on", n.dataset.id === id);
  }
  reveal() {
    this.layer.querySelector(".region.on")?.scrollIntoView({ block: "nearest" });
  }
  destroy() {
    clearTimeout(this.timer);
    this.sizer.disconnect();
    this.bar.destroy();
  }
}

// ===== LIST VIEW =====
class ListView {
  constructor(editor, index) {
    this.editor = editor;
    this.index = index;
    this.page = 0;
    this.root = UI.el("div", "view");
    this.bar = new PageBar("list", index, (p) => editor.showPage(p, index));
    this.pane = UI.el("div", "block-pane");
    this.list = UI.el("div", "block-list");
    if (!index) { this.pane.id = "block-pane"; this.list.id = "block-list"; }
    this.pane.append(this.list);
    this.root.append(this.bar.root, this.pane);
    this.sizer = new ResizeObserver(() => {
      if (this.pane.clientWidth === this.width) return;
      this.width = this.pane.clientWidth;
      this.list.querySelectorAll("textarea").forEach(Editor.fit);
    });
    this.sizer.observe(this.pane);
  }
  get visible() {
    return !this.root.hidden;
  }
  show(page) {
    this.page = page;
    this.bar.show(this.editor.doc, page);
    this.render();
    this.pane.scrollTop = 0;
  }
  render() {
    if (!this.visible) return;
    const t = USER_SETTINGS.text;
    const here = this.editor.blocksOn(this.page);
    const shown = here.filter((b) => !b.hidden);
    const hidden = here.filter((b) => b.hidden);
    const nodes = shown.map((b, i) => this.editor.card(b, i + 1));
    if (!shown.length) nodes.push(UI.el("p", "muted", t.emptyPage));
    if (hidden.length) {
      const d = UI.el("details", "hidden-list");
      d.open = this.hiddenOpen || false;
      d.addEventListener("toggle", () => { this.hiddenOpen = d.open; });
      d.append(UI.el("summary", "", t.hiddenCount(hidden.length)), ...hidden.map((b) => this.editor.card(b, 0)));
      nodes.push(d);
    }
    this.list.replaceChildren(...nodes);
    this.list.querySelectorAll("textarea").forEach(Editor.fit);
  }
  refresh(focus) {
    const top = this.pane.scrollTop;
    const active = this.list.contains(document.activeElement) ? document.activeElement.closest(".card")?.dataset.id : null;
    this.render();
    this.pane.scrollTop = top;
    if (active && !focus?.quiet) this.cardOf(active)?.scrollIntoView({ block: "nearest" });
  }
  sync() {
    const blocks = new Map(this.editor.doc.blocks.map((b) => [b.id, b]));
    for (const a of this.list.querySelectorAll("textarea")) {
      const b = blocks.get(a.closest(".card").dataset.id);
      const value = (a.name === "cell" ? b?.rows?.[a.dataset.row]?.[a.dataset.col]?.t : b?.[a.name]) || "";
      if (a === document.activeElement || a.value === value) continue;
      a.value = value;
      Editor.fit(a);
    }
  }
  cardOf(id) {
    return this.list.querySelector(`.card[data-id="${id}"]`);
  }
  mark(id) {
    for (const n of this.list.querySelectorAll(".card")) n.classList.toggle("on", n.dataset.id === id);
  }
  reveal(id) {
    const card = this.cardOf(id);
    if (card?.closest("details")) card.closest("details").open = true;
    card?.scrollIntoView({ block: "center" });
  }
  destroy() {
    this.sizer.disconnect();
    this.bar.destroy();
  }
}
