// ===== PANE LAYOUT =====
class PaneLayout {
  constructor() {
    this.state = { main: 0.5, compare: 0.5, side: false, marks: true, loose: true };
    try {
      const saved = JSON.parse(localStorage.getItem(USER_SETTINGS.layoutView.key)) || {};
      for (const k of Object.keys(this.state)) if (typeof saved[k] === typeof this.state[k]) this.state[k] = saved[k];
    } catch {}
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

// ===== SEPARATE WINDOW =====
class PopOut {
  constructor(editor, { kind, view, back }) {
    Object.assign(this, { editor, kind, view, back, win: null });
    this.pane = UI.byId(`pane-${kind}`);
    this.button = UI.byId(`pop-${kind}`);
    this.note = UI.byId(`away-${kind}`);
    this.toggle = () => (this.win ? this.close() : this.open());
    this.leave = () => this.close();
    this.button.addEventListener("click", this.toggle);
    this.note.querySelector("button").addEventListener("click", this.leave);
    window.addEventListener("pagehide", this.leave);
  }
  open() {
    const { app } = this.editor;
    const t = USER_SETTINGS.text;
    const { width, height } = USER_SETTINGS.popOut;
    const [w, h] = [Math.round(screen.availWidth * width), Math.round(screen.availHeight * height)];
    const win = window.open("", `reflowbook-${this.kind}`, `popup,width=${w},height=${h}`);
    if (!win) { app.notice(t.errPopUp, true); return; }
    const doc = win.document;
    doc.open();
    doc.write('<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"></head><body class="popout"></body></html>');
    doc.close();
    doc.title = `${t.panes[this.kind]} - ${USER_SETTINGS.appName}`;
    doc.head.append(doc.importNode(document.querySelector("style"), true));
    doc.body.append(this.pane);
    this.win = win;
    UI.docs.add(doc);
    app.listen(doc);
    doc.addEventListener("keydown", (e) => { if (e.key === "Escape") this.editor.escape(); });
    win.addEventListener("pagehide", this.leave);
    this.render();
  }
  close() {
    if (!this.win) return;
    const { win } = this;
    const doc = this.pane.ownerDocument;
    this.win = null;
    this.back(this.pane);
    for (const n of doc.querySelectorAll("#file-input, #token-dialog, #style-dialog")) { if (n.open) n.close(); document.body.append(n); }
    UI.docs.delete(doc);
    win.removeEventListener("pagehide", this.leave);
    win.close();
    this.render();
  }
  render() {
    const t = USER_SETTINGS.text;
    this.note.hidden = !this.win;
    this.button.textContent = this.win ? t.popIn : t.popOut;
    const away = ["page", "list"].filter((k) => !UI.byId(`away-${k}`).hidden);
    UI.byId("away").hidden = !away.length;
    UI.byId("view-edit").classList.toggle("single", away.length > 0);
    this.view.watch();
    this.editor.app.output.arrange();
  }
  destroy() {
    this.close();
    this.button.removeEventListener("click", this.toggle);
    this.note.querySelector("button").removeEventListener("click", this.leave);
    window.removeEventListener("pagehide", this.leave);
  }
}

// ===== PAGE CHOICE =====
class PageBar {
  constructor(id, change) {
    const t = USER_SETTINGS.text;
    this.root = UI.el("div", "view-bar");
    this.prev = UI.el("button", "mini", "←");
    this.next = UI.el("button", "mini", "→");
    this.select = UI.el("select", "compact");
    this.prev.type = this.next.type = "button";
    this.prev.setAttribute("aria-label", t.prevPage);
    this.next.setAttribute("aria-label", t.nextPage);
    this.select.setAttribute("aria-label", t.choosePage);
    for (const k of ["prev", "next", "select"]) this[k].id = `${id}-${k}`;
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
  constructor(editor) {
    this.editor = editor;
    this.page = 0;
    this.zoom = 1;
    this.root = UI.byId("page-view");
    this.bar = new PageBar("page", (p) => { editor.showPage(p); editor.app.output.followPage(editor.page); });
    this.pane = UI.el("div", "page-pane");
    this.frame = UI.el("div", "page-frame");
    this.canvas = UI.el("canvas");
    this.layer = UI.el("div", "page-layer");
    this.none = UI.el("div", "page-none");
    const open = UI.el("button", "", USER_SETTINGS.text.openPdf);
    open.type = "button";
    open.dataset.linkPdf = "";
    this.none.append(UI.el("p", "", USER_SETTINGS.text.noPdf), open);
    this.pane.id = "page-pane";
    this.canvas.id = "page-canvas";
    this.layer.id = "page-layer";
    this.frame.append(this.canvas, this.layer);
    this.pane.append(this.frame, this.none);
    this.bar.root.append(UI.byId("zoom"));
    this.root.append(this.bar.root, this.pane);
    this.bindings = [];
    const on = (id, name, fn) => { const n = UI.byId(id); n.addEventListener(name, fn); this.bindings.push([n, name, fn]); };
    const { step } = USER_SETTINGS.zoom;
    on("zoom-out", "click", () => this.setZoom((Math.ceil(this.zoom / step - 0.01) - 1) * step));
    on("zoom-in", "click", () => this.setZoom((Math.floor(this.zoom / step + 0.01) + 1) * step));
    on("zoom-range", "input", (e) => this.setZoom(Number(e.target.value) / 100));
    on("fit-whole", "click", () => this.setZoom(1));
    const marks = UI.byId("show-marks");
    marks.checked = editor.layout.state.marks;
    this.layer.classList.toggle("bare", !marks.checked);
    on("show-marks", "change", () => { editor.layout.set({ marks: marks.checked }); this.layer.classList.toggle("bare", !marks.checked); });
    this.watch();
    this.renderZoom();
  }
  watch() {
    this.sizer?.disconnect();
    const win = this.pane.ownerDocument.defaultView;
    this.sizer = new win.ResizeObserver(() => this.later());
    this.sizer.observe(this.pane);
  }
  later() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.render(), USER_SETTINGS.editor.resizeMs);
  }
  setZoom(v) {
    const { min, max } = USER_SETTINGS.zoom;
    this.zoom = Math.min(max, Math.max(min, v));
    this.renderZoom();
    if (!this.base || this.frame.hidden) return;
    this.place();
    this.later();
  }
  renderZoom() {
    const { min, max } = USER_SETTINGS.zoom;
    const n = Math.round(this.zoom * 100);
    const range = UI.byId("zoom-range");
    range.min = min * 100;
    range.max = max * 100;
    range.value = n;
    UI.byId("zoom-value").textContent = `${n}%`;
    UI.byId("zoom-out").disabled = this.zoom <= min;
    UI.byId("zoom-in").disabled = this.zoom >= max;
  }
  place() {
    const cfg = USER_SETTINGS.editor;
    const { pane, frame, base } = this;
    const at = (from, size, view, whole) => (from + view / 2 - size) / (whole || 1);
    const [x, y] = [at(pane.scrollLeft, frame.offsetLeft - pane.offsetLeft, pane.clientWidth, frame.offsetWidth), at(pane.scrollTop, frame.offsetTop - pane.offsetTop, pane.clientHeight, frame.offsetHeight)];
    const whole = Math.min((pane.clientWidth - cfg.pagePad * 2) / base.width, (pane.clientHeight - cfg.pagePad * 2) / base.height);
    const scale = Math.max(cfg.pageScaleMin, whole) * this.zoom;
    frame.style.width = `${Math.floor(base.width * scale)}px`;
    frame.style.height = `${Math.floor(base.height * scale)}px`;
    pane.scrollLeft = frame.offsetLeft - pane.offsetLeft + x * frame.offsetWidth - pane.clientWidth / 2;
    pane.scrollTop = frame.offsetTop - pane.offsetTop + y * frame.offsetHeight - pane.clientHeight / 2;
    return scale;
  }
  show(page) {
    this.page = page;
    this.bar.show(this.editor.doc, page);
    this.render();
    this.pane.scrollTop = 0;
  }
  async render() {
    const { app, doc } = this.editor;
    if (!doc || !this.pane.clientWidth) return;
    const has = !!app.pdfData && !!app.reader.doc;
    this.frame.hidden = !has;
    this.none.hidden = has;
    if (!has) return;
    const n = doc.source.from + this.page;
    if (n > app.reader.doc.numPages) return;
    const turn = (this.turn = (this.turn || 0) + 1);
    const base = (await app.reader.doc.getPage(n)).getViewport({ scale: 1 });
    if (turn !== this.turn) return;
    this.base = base;
    const scale = this.place();
    this.renderLayer();
    const work = document.createElement("canvas");
    await app.reader.renderTo(work, n, scale * (this.pane.ownerDocument.defaultView?.devicePixelRatio || 1));
    if (turn !== this.turn) return;
    this.canvas.width = work.width;
    this.canvas.height = work.height;
    this.canvas.getContext("2d").drawImage(work, 0, 0);
  }
  renderLayer() {
    let order = 0;
    this.layer.replaceChildren(...this.editor.blocksOn(this.page).flatMap((b) => {
      const seen = this.editor.seen(b);
      const no = seen ? ++order : "";
      return b.regions.filter((r) => r.p === this.page).map((r) => {
        const d = UI.el("div", "region");
        d.dataset.id = b.id;
        d.dataset.type = seen ? b.type : "hidden";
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
    for (const [node, name, fn] of this.bindings) node.removeEventListener(name, fn);
  }
}

// ===== CARD SORTER =====
class CardSorter {
  constructor(editor) {
    this.editor = editor;
    this.view = editor.listView;
    this.list = this.view.list;
    this.bindings = [];
    const on = (name, fn, capture) => { this.list.addEventListener(name, fn, capture); this.bindings.push([name, fn, capture]); };
    on("pointerdown", (e) => this.press(e));
    on("pointermove", (e) => this.move(e));
    on("pointerup", () => this.drop());
    on("pointercancel", () => this.cancel());
    on("click", (e) => { if (this.moved) { e.stopPropagation(); this.moved = false; } }, true);
  }
  static slide(node, from) {
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : USER_SETTINGS.drag.slideMs;
    if (from && ms) node.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], { duration: ms, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
  press(e) {
    this.moved = false;
    const head = e.target.closest(".card:not([data-hidden]) .card-head");
    if (!head || e.target.closest("button, select, input") || e.shiftKey || e.button !== 0 || this.id || (e.pointerType === "touch" && !e.target.closest(".grip"))) return;
    this.ready = { id: head.closest(".card").dataset.id, y: e.clientY, pointer: e.pointerId };
  }
  move(e) {
    if (this.ready && Math.abs(e.clientY - this.ready.y) >= USER_SETTINGS.drag.start) this.lift();
    if (!this.id || this.dropping) return;
    e.preventDefault();
    this.y = e.clientY;
    this.follow();
  }
  lift() {
    const { id, y, pointer } = this.ready;
    this.ready = null;
    this.editor.commit();
    const card = this.view.cardOf(id);
    if (!card) return;
    this.id = id;
    this.card = card;
    this.moved = true;
    this.grab = y - card.getBoundingClientRect().top;
    this.ids = this.editor.groupOf(id);
    this.start = this.order().join();
    if (this.ids.length > 1) {
      this.card = UI.el("div", "lift-group");
      const cards = this.ids.map((x) => this.view.cardOf(x));
      const spot = card.getBoundingClientRect().top;
      (cards[0].closest(".box-group") || cards[0]).before(this.card);
      this.card.append(...cards);
      this.view.pane.scrollTop += card.getBoundingClientRect().top - spot;
      this.grab = y - this.card.getBoundingClientRect().top;
    }
    this.list.setPointerCapture(pointer);
    this.list.classList.add("sorting");
    this.card.classList.add("lifted");
    this.win = this.list.ownerDocument.defaultView;
    this.y = y;
    this.win.requestAnimationFrame(() => this.scroll());
  }
  order() {
    return this.view.shownCards().map((c) => c.dataset.id);
  }
  scroll() {
    if (!this.id || this.dropping) return;
    const { edge, speed } = USER_SETTINGS.drag;
    const r = this.view.pane.getBoundingClientRect();
    const near = this.y < r.top + edge ? (this.y - r.top - edge) / edge : this.y > r.bottom - edge ? (this.y - r.bottom + edge) / edge : 0;
    if (near) {
      const was = this.view.pane.scrollTop;
      this.view.pane.scrollTop += Math.max(-1, Math.min(1, near)) * speed;
      if (this.view.pane.scrollTop !== was) this.follow();
    }
    this.win.requestAnimationFrame(() => this.scroll());
  }
  follow() {
    const { card, list } = this;
    const top = this.y - this.grab - list.getBoundingClientRect().top;
    const cards = this.view.shownCards();
    const at = cards.findIndex((c) => card.contains(c));
    const room = card.offsetHeight + parseFloat(getComputedStyle(list).rowGap);
    const others = cards.filter((c) => !card.contains(c));
    const to = others.filter((c, i) => c.offsetTop - (i >= at ? room : 0) + c.offsetHeight / 2 < top).length;
    if (to !== at) this.place(others, to);
    card.style.transform = `translateY(${top - card.offsetTop}px)`;
  }
  place(others, to) {
    const { card, list } = this;
    const blocks = new Map(this.editor.doc.blocks.map((b) => [b.id, b]));
    const [prev, next] = [others[to - 1], others[to]];
    const group = this.ids.map((id) => blocks.get(id));
    const boxes = Editor.boxesOf(group, blocks.get(prev?.dataset.id), blocks.get(next?.dataset.id), others.map((c) => blocks.get(c.dataset.id)));
    const box = new Set(boxes).size === 1 && others.some((c) => blocks.get(c.dataset.id).box === boxes[0]) ? boxes[0] : null;
    const groupOf = (c) => c?.closest(".box-group");
    const seen = others.map((c) => c.getBoundingClientRect().top);
    if (box && blocks.get(next?.dataset.id)?.box === box) next.before(card);
    else if (box) prev.after(card);
    else if (next) (groupOf(next) || next).before(card);
    else if (prev) (groupOf(prev) || prev).after(card);
    else list.prepend(card);
    others.forEach((c, i) => {
      c.getAnimations().forEach((a) => a.cancel());
      CardSorter.slide(c, seen[i] - c.getBoundingClientRect().top);
    });
    this.view.shownCards().forEach((c, i) => { c.querySelector(".badge").textContent = i + 1; });
  }
  async drop() {
    this.ready = null;
    if (!this.id || this.dropping) return;
    this.dropping = true;
    const { card, id } = this;
    const ids = this.order();
    const from = card.style.transform;
    card.style.transform = "";
    await card.animate([{ transform: from }, { transform: "none" }], { duration: USER_SETTINGS.drag.dropMs, easing: "ease-out" }).finished.catch(() => {});
    if (this.id !== id) return;
    const group = this.ids;
    this.release();
    if (ids.join() !== this.start) this.editor.moveBlocks(group, ids[ids.indexOf(group.at(-1)) + 1]); else if (group.length > 1) this.view.refresh();
    this.editor.select(id, "list");
  }
  release() {
    this.card?.classList.remove("lifted");
    if (this.card) this.card.style.transform = "";
    this.list.classList.remove("sorting");
    this.id = this.card = this.ready = null;
    this.dropping = false;
  }
  cancel() {
    this.ready = null;
    if (!this.id) return;
    this.release();
    this.view.refresh();
  }
  destroy() {
    for (const [name, fn, capture] of this.bindings) this.list.removeEventListener(name, fn, capture);
  }
}

// ===== LIST VIEW =====
class ListView {
  constructor(editor) {
    this.editor = editor;
    this.page = 0;
    this.root = UI.byId("list-view");
    this.bar = new PageBar("list", (p) => editor.showPage(p));
    this.pane = UI.el("div", "block-pane");
    this.list = UI.el("div", "block-list");
    this.pane.id = "block-pane";
    this.list.id = "block-list";
    this.pane.append(this.list);
    this.root.append(this.bar.root, this.pane);
    this.watch();
  }
  watch() {
    this.sizer?.disconnect();
    const win = this.pane.ownerDocument.defaultView;
    this.sizer = new win.ResizeObserver(() => {
      if (this.pane.clientWidth === this.width) return;
      this.width = this.pane.clientWidth;
      this.fit();
    });
    this.sizer.observe(this.pane);
  }
  show(page) {
    this.page = page;
    this.bar.show(this.editor.doc, page);
    this.render();
    this.pane.scrollTop = 0;
  }
  render() {
    const t = USER_SETTINGS.text;
    const here = this.editor.blocksOn(this.page);
    const shown = here.filter((b) => this.editor.seen(b));
    const left = here.filter((b) => BookDoc.left(this.editor.doc, b));
    const hidden = here.filter((b) => b.hidden);
    const nodes = [];
    let group = null;
    shown.forEach((b, i) => {
      const card = this.editor.card(b, i + 1);
      if (!b.box) { group = null; nodes.push(card); return; }
      if (group?.dataset.box !== b.box) {
        group = UI.el("section", "box-group");
        group.dataset.box = b.box;
        const head = UI.el("p", "box-head");
        head.append(UI.el("b", "", t.boxHead), UI.el("span", "muted", t.boxHint));
        group.append(head);
        nodes.push(group);
      }
      group.append(card);
    });
    if (!shown.length) nodes.push(UI.el("p", "muted", t.emptyPage));
    if (left.length) nodes.push(UI.el("p", "muted left-note", t.leftNote(left.length)));
    if (hidden.length) {
      const d = UI.el("details", "hidden-list");
      d.open = this.hiddenOpen || false;
      d.addEventListener("toggle", () => { this.hiddenOpen = d.open; });
      d.append(UI.el("summary", "", t.hiddenCount(hidden.length)), ...hidden.map((b) => this.editor.card(b, 0)));
      nodes.push(d);
    }
    this.list.replaceChildren(...nodes);
    this.fit();
    this.editor.picked = Editor.runOf(this.editor.picked, this.order());
    this.markPicked();
    this.editor.renderTools();
  }
  fit() {
    this.list.querySelectorAll("textarea").forEach(Editor.fit);
  }
  order() {
    return this.shownCards().map((c) => c.dataset.id);
  }
  markPicked() {
    const t = USER_SETTINGS.text;
    const { picked } = this.editor;
    const cards = this.shownCards();
    const from = cards.findIndex((c) => c.dataset.id === picked[0]);
    const to = from + picked.length - 1;
    cards.forEach((c, i) => {
      const on = picked.includes(c.dataset.id);
      const box = c.querySelector(".pick");
      c.classList.toggle("picked", on);
      box.checked = on;
      box.disabled = from >= 0 && (on ? i !== from && i !== to : i !== from - 1 && i !== to + 1);
      box.title = box.disabled ? t.pickFar : t.pickHint;
      c.querySelector('[data-act="up"]').disabled = on ? from === 0 : i === 0;
      c.querySelector('[data-act="down"]').disabled = on ? to === cards.length - 1 : i === cards.length - 1;
    });
  }
  firstSeen() {
    const top = this.pane.getBoundingClientRect().top;
    return Math.max(0, this.shownCards().findIndex((c) => c.getBoundingClientRect().bottom > top));
  }
  shownCards() {
    return [...this.list.querySelectorAll(".card:not([data-hidden])")];
  }
  refresh(focus) {
    const top = this.pane.scrollTop;
    const focused = this.list.ownerDocument.activeElement;
    const active = this.list.contains(focused) ? focused.closest(".card")?.dataset.id : null;
    const was = new Map(this.shownCards().map((c) => [c.dataset.id, c.offsetTop]));
    this.render();
    const held = this.hold && this.cardOf(this.hold);
    this.hold = null;
    this.pane.scrollTop = top + (held ? held.offsetTop - was.get(held.dataset.id) : 0);
    this.slide(was, this.pane.scrollTop - top);
    if (held) return;
    const to = focus?.id || (!focus?.quiet && active);
    if (to) this.cardOf(to)?.scrollIntoView({ block: "nearest" });
  }
  slide(was, shift) {
    const now = this.shownCards();
    const kept = now.filter((c) => was.has(c.dataset.id));
    if (!kept.some((c, i) => i && was.get(c.dataset.id) < was.get(kept[i - 1].dataset.id))) return;
    const tops = kept.map((c) => c.offsetTop);
    kept.forEach((c, i) => CardSorter.slide(c, was.get(c.dataset.id) - tops[i] + shift));
  }
  sync(id) {
    const own = this.editor.doc.allRuby && this.editor.doc.blocks.find((b) => b.id === id);
    if (own) this.cardOf(id)?.querySelector(".tokens")?.replaceWith(this.editor.readings(own));
    const blocks = new Map(this.editor.doc.blocks.map((b) => [b.id, b]));
    const focused = this.list.ownerDocument.activeElement;
    for (const a of this.list.querySelectorAll("textarea")) {
      const b = blocks.get(a.closest(".card").dataset.id);
      const value = b ? Editor.valueOf(b, { ...a.dataset, name: a.name }) : "";
      if (a === focused || a.value === value) continue;
      a.value = value;
      Editor.fit(a);
    }
    for (const n of this.list.querySelectorAll(".shown")) {
      const b = blocks.get(n.closest(".card").dataset.id);
      if (b && !n.parentElement.contains(focused)) Editor.paint(n, Editor.valueOf(b, n.dataset));
    }
    this.editor.renderTools();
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
