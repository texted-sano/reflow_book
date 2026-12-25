// ===== ACTIVITY =====
class Activity {
  constructor() {
    this.busy = 0;
    this.cancelled = false;
    this.onCancel = () => { this.cancelled = true; UI.byId("activity-cancel").disabled = true; };
    UI.byId("activity-cancel").addEventListener("click", this.onCancel);
  }
  async run(label, job) {
    this.busy++;
    this.cancelled = false;
    UI.byId("busy").hidden = false;
    UI.byId("activity-cancel").disabled = false;
    this.step(label);
    try { return await job(); } finally {
      this.busy--;
      if (!this.busy) UI.byId("busy").hidden = true;
    }
  }
  step(label, done = 0, total = 0) {
    UI.byId("activity-label").textContent = label;
    const bar = UI.byId("activity-bar");
    if (total) { bar.max = total; bar.value = done; } else bar.removeAttribute("value");
  }
  check() {
    if (this.cancelled) throw Object.assign(new Error("cancelled"), { cancelled: true });
  }
  destroy() {
    UI.byId("activity-cancel").removeEventListener("click", this.onCancel);
  }
}

// ===== STORAGE =====
class WorkStore {
  open() {
    this.opening ||= new Promise((resolve, reject) => {
      const cfg = USER_SETTINGS.autoSave;
      const req = indexedDB.open(cfg.db, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(cfg.works, { keyPath: "id" });
        req.result.createObjectStore(cfg.files);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((err) => { this.opening = null; throw err; });
    return this.opening;
  }
  async run(store, mode, action) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = action(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  get(store, key) { return this.run(store, "readonly", (s) => s.get(key)); }
  all(store) { return this.run(store, "readonly", (s) => s.getAll()); }
  put(store, value, key) { return this.run(store, "readwrite", (s) => (key === undefined ? s.put(value) : s.put(value, key))); }
  remove(store, key) { return this.run(store, "readwrite", (s) => s.delete(key)); }
  range(id) { return IDBKeyRange.bound(`${id}|`, `${id}|\uffff`); }
}

class AutoSave {
  constructor(app) {
    this.app = app;
    this.store = new WorkStore();
    this.cfg = USER_SETTINGS.autoSave;
    this.saved = new Set();
    this.id = null;
    this.onHide = () => { if (document.visibilityState === "hidden") this.flush(); };
    document.addEventListener("visibilitychange", this.onHide);
  }
  begin(id) {
    clearTimeout(this.timer);
    this.timer = null;
    this.saved = new Set();
    this.id = id || `w${Date.now().toString(36)}`;
  }
  touch() {
    this.show(USER_SETTINGS.text.saving);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.cfg.delayMs);
  }
  show(text) {
    UI.byId("save-state").textContent = text;
  }
  async flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const { doc, assets, pdfData } = this.app;
    if (!doc || !this.id) return;
    const id = this.id;
    try {
      if (pdfData && !this.saved.has("pdf")) { await this.store.put(this.cfg.files, pdfData, `${id}|pdf`); this.saved.add("pdf"); }
      for (const [key, a] of assets) if (!this.saved.has(key)) { await this.store.put(this.cfg.files, a, `${id}|a|${key}`); this.saved.add(key); }
      await this.store.put(this.cfg.works, { id, title: doc.title, time: Date.now(), doc });
      await this.prune();
      if (!this.timer) this.show(USER_SETTINGS.text.savedAt(new Date()));
    } catch (err) {
      this.show(USER_SETTINGS.text.saveFailed);
      if (!this.warned) this.app.notice(USER_SETTINGS.text.errStore, true);
      this.warned = true;
    }
  }
  async list() {
    try { return (await this.store.all(this.cfg.works)).sort((a, b) => b.time - a.time); } catch { return []; }
  }
  async prune() {
    for (const w of (await this.list()).slice(this.cfg.keep)) await this.remove(w.id);
  }
  async remove(id) {
    await this.store.remove(this.cfg.works, id);
    await this.store.run(this.cfg.files, "readwrite", (s) => s.delete(this.store.range(id)));
  }
  async load(id) {
    const work = await this.store.get(this.cfg.works, id);
    const keys = await this.store.run(this.cfg.files, "readonly", (s) => s.getAllKeys(this.store.range(id)));
    const assets = new Map();
    for (const k of keys) if (k.startsWith(`${id}|a|`)) assets.set(k.slice(id.length + 3), await this.store.get(this.cfg.files, k));
    const pdf = keys.includes(`${id}|pdf`) ? await this.store.get(this.cfg.files, `${id}|pdf`) : null;
    return { doc: BookDoc.normalize(work.doc), assets, pdf };
  }
  destroy() {
    clearTimeout(this.timer);
    document.removeEventListener("visibilitychange", this.onHide);
  }
}

// ===== FIGURES =====
class FigureCutter {
  constructor(reader) {
    this.reader = reader;
    this.key = "";
  }
  async page(n) {
    if (this.key === n) return this.paint;
    this.clear();
    this.paint = await this.reader.paintList(n);
    this.key = n;
    return this.paint;
  }
  clear() {
    if (this.paint) this.reader.release(this.paint);
    this.paint = null;
    this.key = "";
  }
  async cut(n, r, how) {
    return (await this.make(n, r, how)).image;
  }
  async make(n, r, { blocks = [], own = null, whole = false, drawn = false } = {}) {
    const cfg = USER_SETTINGS.figure;
    const paint = await this.page(n);
    const { width, height } = paint.page.getViewport({ scale: 1 });
    const real = (o) => ({ x: o.x * width, y: o.y * height, w: o.w * width, h: o.h * height });
    const frame = Rect.intersect(real(r), { x: 0, y: 0, w: width, h: height }) || { x: 0, y: 0, w: 1, h: 1 };
    const others = blocks.filter((b) => b !== own);
    const texts = others.filter((b) => b.text && (!b.hidden || b.role === "furniture")).flatMap((b) => b.regions).filter((o) => o.p === r.p).map(real);
    const near = blocks.flatMap((b) => b.near || []).filter((o) => o.p === r.p).map(real);
    const marks = (own?.marks || []).filter((o) => o.p === r.p).map(real);
    const rivals = others.filter((b) => b.type === "figure").flatMap((b) => b.regions).filter((o) => o.p === r.p).map(real);
    const plan = FigureCutter.plan(paint.shapes, frame, { texts, near, marks, rivals });
    const all = whole || (drawn && !plan.photo);
    const { drop, box } = all ? { drop: new Set(), box: frame } : plan;
    const scale = Math.min(cfg.scale, cfg.maxPx / Math.max(box.w, box.h));
    const part = await this.reader.renderPart(paint, box, scale, drop);
    const out = document.createElement("canvas");
    out.width = part.width;
    out.height = part.height;
    const g = out.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(part, 0, 0);
    return { whole: all, image: { url: out.toDataURL(cfg.type, cfg.quality), w: out.width, h: out.height, show: Math.round(box.w * cfg.showScale) } };
  }
  static plan(shapes, frame, { texts, near, marks, rivals }) {
    const cfg = USER_SETTINGS.figure;
    const grow = (o, side, top, low = cfg.slack) => ({ x: o.x - side, y: o.y - top, w: o.w + side * 2, h: o.h + top + low });
    const inside = shapes.filter((s) => Rect.overlap(s, frame) > 0);
    const letters = shapes.filter((s) => s.kind === "text");
    const said = [...texts, ...near].map((o) => ({ ...grow(o, 1, 1, 1), ruby: grow(o, cfg.slack, cfg.rubyRoom), signs: grow(o, cfg.markRoom, cfg.slack), tall: Math.max(0, ...letters.filter((s) => Rect.hasCenter(o, s)).map((s) => s.h)) }));
    const tied = (o, s) => {
      const line = letters.filter((l) => l !== s && l.s && Rect.hasCenter(o, l) && Rect.spanY(l, s) > Math.min(l.h, s.h) / 2);
      return line.length ? line.some((l) => -Rect.spanX(l, s) < Math.max(l.h, s.h) * cfg.wordGap) : !USER_SETTINGS.axisLabel.test(s.s);
    };
    const spoken = (s) => said.some((o) => (Rect.hasCenter(o, s) && tied(o, s)) || (s.h < o.tall * cfg.rubySize && Rect.hasCenter(o.ruby, s)) || (USER_SETTINGS.captionSign.test(s.s) && Rect.hasCenter(o.signs, s)));
    const mine = marks.map((o) => grow(o, 1, cfg.slack, 1));
    const foreign = (s) => !Rect.hasCenter(frame, s) || (!mine.some((o) => Rect.hasCenter(o, s)) && spoken(s));
    const images = inside.filter((s) => s.kind === "image");
    const main = images.filter((s) => Rect.area(s) < Rect.area(frame) * cfg.backdropShare).reduce((a, s) => (!a || Rect.overlap(s, frame) > Rect.overlap(a, frame) ? s : a), null);
    const own = inside.filter((s) => s.kind === "text" && !foreign(s));
    if (main && Rect.overlap(main, frame) >= Rect.area(frame) * cfg.photoShare && own.reduce((n, s) => n + s.s.length, 0) <= cfg.photoLabels) {
      return { drop: new Set(shapes.filter((s) => s.at !== main.at).map((s) => s.at)), box: Rect.intersect(main, frame), photo: true };
    }
    const here = [...texts, ...near].filter((o) => Rect.overlap(o, frame) > 0);
    const backs = inside.filter((s) => s.kind !== "text" && here.some((o) => Rect.contains(s, o, cfg.slack) && Rect.area(s) < Rect.area(o) * cfg.panelShare) && !own.some((o) => Rect.hasCenter(s, o)));
    const panels = [...near.map((o) => grow(o, cfg.markRoom, cfg.slack)), ...backs.map((o) => grow(o, cfg.slack, cfg.slack))];
    const away = (s) => (s.kind === "text" ? foreign(s) : (panels.some((o) => Rect.contains(o, s)) && !mine.some((o) => Rect.overlap(o, s) > 0)) || (s.kind === "image" && !Rect.hasCenter(frame, s) && Rect.overlap(s, frame) < Rect.area(frame) * cfg.stray && rivals.some((o) => Rect.hasCenter(o, s))));
    const drop = new Set();
    const kept = new Set();
    for (const s of shapes) (Rect.overlap(s, frame) > 0 && !away(s) ? kept : drop).add(s.at);
    for (const at of kept) drop.delete(at);
    return { drop, box: frame };
  }
}

// ===== APP =====
class App {
  constructor() {
    this.reader = new PdfReader();
    this.cutter = new FigureCutter(this.reader);
    this.maker = new ReadingMaker(new MorphAnalyzer());
    this.exporter = new HtmlExporter(this.maker);
    this.activity = new Activity();
    this.save = new AutoSave(this);
    this.doc = null;
    this.assets = new Map();
    this.pdfData = null;
    this.editor = new Editor(this);
    this.words = new WordPanel(this);
    this.styles = new StylePanel(this);
    this.output = new OutputPanel(this);
    this.bind();
    this.showStart();
  }
  bind() {
    const input = UI.byId("file-input");
    let depth = 0;
    const on = (node, name, fn) => { node.addEventListener(name, fn); this.bindings.push([node, name, fn]); };
    const both = (name, fn) => { on(document, name, fn); this.shared.push([name, fn]); };
    this.bindings = [];
    this.shared = [];
    both("click", (e) => e.target.closest?.("[data-close]")?.closest("dialog").close());
    on(input, "change", () => { const f = input.files[0]; input.value = ""; if (f) this.openFile(f); });
    on(UI.byId("drop-zone"), "click", () => input.click());
    on(UI.byId("btn-open"), "click", () => input.click());
    both("click", (e) => {
      if (!e.target.closest?.("[data-link-pdf]")) return;
      e.target.ownerDocument.body.append(input);
      input.click();
    });
    on(UI.byId("step-open"), "click", () => { this.output.close(); this.showStart(); });
    on(UI.byId("step-edit"), "click", () => { if (this.doc && UI.byId("view-edit").hidden) this.showEdit(); });
    on(UI.byId("btn-undo"), "click", () => this.move(this.undoStack, this.redoStack, USER_SETTINGS.text.undone));
    on(UI.byId("btn-redo"), "click", () => this.move(this.redoStack, this.undoStack, USER_SETTINGS.text.redone));
    on(UI.byId("doc-title"), "change", (e) => this.update({ title: e.target.value.trim() || this.doc.title }));
    on(document, "dragenter", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { depth++; UI.byId("drop-cover").hidden = false; } });
    on(document, "dragleave", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files") && --depth <= 0) { depth = 0; UI.byId("drop-cover").hidden = true; } });
    both("dragover", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
    both("drop", (e) => {
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      e.preventDefault();
      depth = 0;
      UI.byId("drop-cover").hidden = true;
      this.openFile(f);
    });
    both("keydown", (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || Editor.typed(e.target) || (e.target.tagName === "TEXTAREA" && this.editor.dirty(e.target)) || !this.doc) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); UI.byId("btn-undo").click(); }
      if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); UI.byId("btn-redo").click(); }
    });
    both("keydown", (e) => this.editor.onKey(e));
    on(UI.byId("btn-help"), "click", () => UI.byId("help-dialog").showModal());
    on(UI.byId("resume-list"), "click", (e) => {
      const b = e.target.closest("button[data-id]");
      if (!b) return;
      if (b.dataset.act === "remove") this.save.remove(b.dataset.id).then(() => this.renderResume()); else this.resume(b.dataset.id);
    });
  }
  listen(doc) {
    for (const [name, fn] of this.shared) doc.addEventListener(name, fn);
  }
  notice(text, bad = false, undo = false) {
    const n = UI.byId("notice");
    const shut = UI.el("button", "small", USER_SETTINGS.text.close);
    shut.type = "button";
    shut.addEventListener("click", () => { n.hidden = true; });
    const back = UI.el("button", "small", USER_SETTINGS.text.undo);
    back.type = "button";
    back.addEventListener("click", () => UI.byId("btn-undo").click());
    n.replaceChildren(UI.el("span", "", text), ...(undo ? [back] : []), shut);
    const panel = UI.byId("style-dialog");
    (panel.open ? panel : document.body).append(n);
    n.classList.toggle("bad", bad);
    n.hidden = !text;
    clearTimeout(this.noticeTimer);
    if (text && !bad) this.noticeTimer = setTimeout(() => { n.hidden = true; }, USER_SETTINGS.editor.noticeMs);
  }
  showStart() {
    this.editor.gather();
    UI.byId("view-start").hidden = false;
    UI.byId("view-edit").hidden = true;
    for (const n of document.querySelectorAll("[data-edit]")) n.hidden = true;
    this.renderSteps();
    this.renderResume();
  }
  renderSteps() {
    const now = !UI.byId("view-start").hidden ? "step-open" : UI.byId("preview-dialog").open ? "btn-preview" : "step-edit";
    for (const b of UI.byId("steps").children) {
      b.disabled = b.id !== "step-open" && !this.doc;
      if (b.id === now) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
    }
  }
  showEdit() {
    UI.byId("view-start").hidden = true;
    UI.byId("view-edit").hidden = false;
    for (const n of document.querySelectorAll("[data-edit]")) n.hidden = false;
    this.renderBar();
    this.renderSteps();
  }
  async renderResume() {
    const list = await this.save.list();
    const t = USER_SETTINGS.text;
    UI.byId("resume").hidden = !list.length;
    UI.byId("resume-list").replaceChildren(...list.map((w) => {
      const li = UI.el("li");
      const open = UI.el("button", "", w.title || t.unread);
      open.dataset.id = w.id;
      const del = UI.el("button", "mini danger-text", "消す");
      del.dataset.id = w.id;
      del.dataset.act = "remove";
      del.setAttribute("aria-label", `${w.title}の自動保存を消す`);
      li.append(open, UI.el("span", "muted", t.resumeTime(new Date(w.time))), del);
      return li;
    }));
  }
  // OPEN
  async openFile(file) {
    const t = USER_SETTINGS.text;
    if (this.activity.busy) return;
    this.notice("");
    const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
    if (!isPdf && !/\.html?$/i.test(file.name)) { this.notice(t.errFile, true); return; }
    try {
      if (isPdf) await this.openPdf(file); else await this.openHtml(file);
    } catch (err) {
      if (err?.cancelled) this.notice(t.cancelled);
      else if (err?.name === "PasswordException") this.notice(t.errPassword, true);
      else this.notice(isPdf ? t.errPdf(err?.message || err) : t.errHtml(err?.message || err), true);
      if (!this.doc) this.showStart();
    }
  }
  async openPdf(file) {
    const t = USER_SETTINGS.text;
    const data = await file.arrayBuffer();
    if (this.doc && !this.pdfData && (await this.linkPdf(data))) return;
    if (this.doc && !window.confirm(t.confirmDrop)) return;
    await this.save.flush();
    this.cutter.clear();
    try {
      const total = await this.activity.run(t.actOpen, () => this.reader.open(data.slice(0)));
      const range = total > USER_SETTINGS.convertAskPages ? await this.askRange(total) : { from: 1, to: total };
      if (range) await this.activity.run(t.actRead, () => this.convert(file.name, data, range)); else await this.restorePdf();
    } catch (err) {
      await this.restorePdf();
      throw err;
    }
  }
  async restorePdf() {
    this.cutter.clear();
    if (this.doc && this.pdfData) await this.reader.open(this.pdfData.slice(0)); else await this.reader.close();
  }
  askRange(total) {
    const t = USER_SETTINGS.text;
    const box = UI.byId("range-dialog");
    const from = UI.byId("range-from");
    const to = UI.byId("range-to");
    UI.byId("range-note").textContent = t.pagesOf(total);
    from.max = to.max = total;
    from.value = 1;
    to.value = total;
    UI.byId("range-error").textContent = "";
    box.returnValue = "";
    box.showModal();
    return new Promise((resolve) => {
      const submit = (e) => {
        const a = Number(from.value);
        const b = Number(to.value);
        if (e.submitter?.value === "ok" && !(Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b <= total && a <= b)) {
          e.preventDefault();
          UI.byId("range-error").textContent = t.errRange(total);
        }
      };
      const form = box.querySelector("form");
      form.addEventListener("submit", submit);
      box.addEventListener("close", () => {
        form.removeEventListener("submit", submit);
        resolve(box.returnValue === "ok" ? { from: Number(from.value), to: Number(to.value) } : null);
      }, { once: true });
    });
  }
  async convert(name, data, { from, to }) {
    const t = USER_SETTINGS.text;
    const act = this.activity;
    const pages = await this.reader.readPages(from, to, (d, n) => act.step(t.actRead, d, n), () => act.cancelled);
    act.step(t.actLayout);
    await new Promise((r) => setTimeout(r, 0));
    const { blocks, labels } = new BookAnalyzer(pages).run();
    const doc = BookDoc.create({ blocks, labels, title: name.replace(/\.pdf$/i, ""), source: { name, fingerprint: this.reader.fingerprint, from, count: pages.length } });
    const assets = new Map();
    const figs = doc.blocks.filter((b) => b.type === "figure");
    for (const [i, b] of figs.entries()) {
      act.step(t.actFigures, i, figs.length);
      act.check();
      b.asset = `f${b.id}`;
      assets.set(b.asset, await this.cutter.cut(from + b.page, b.regions[0], { blocks: doc.blocks, own: b }));
    }
    act.step(t.actDict);
    await this.maker.morph.load();
    this.pdfData = data;
    this.begin(doc, assets);
    const empty = pages.map((p, i) => (p.stats.chars ? 0 : i + from)).filter(Boolean);
    const sum = (k) => pages.reduce((a, p) => a + p.stats[k], 0);
    const chars = sum("chars") || 1;
    const warn = [empty.length ? t.warnImage(empty.slice(0, 20).join("、")) : "", sum("garbled") / chars > 0.005 ? t.warnGarbled : "", sum("vertical") / chars > 0.4 ? t.warnVertical : ""].filter(Boolean);
    this.notice(warn.length ? warn.join(" ") : t.loaded(pages.length), warn.length > 0);
  }
  async openHtml(file) {
    const t = USER_SETTINGS.text;
    const { doc, assets } = HtmlImporter.parse(await file.text());
    if (this.doc && !window.confirm(t.confirmDrop)) return;
    await this.save.flush();
    await this.activity.run(t.actDict, () => this.maker.morph.load());
    this.pdfData = null;
    await this.reader.close();
    this.cutter.clear();
    this.begin(doc, assets);
    this.notice(t.reopened);
  }
  async linkPdf(data) {
    await this.reader.open(data.slice(0));
    this.cutter.clear();
    if (this.reader.fingerprint !== this.doc.source.fingerprint) { await this.reader.close(); return false; }
    this.pdfData = data;
    this.showEdit();
    this.editor.renderPages();
    this.notice(USER_SETTINGS.text.pdfLinked);
    this.save.touch();
    return true;
  }
  async resume(id) {
    const t = USER_SETTINGS.text;
    try {
      await this.activity.run(t.actDict, async () => {
        await this.maker.morph.load();
        if (this.doc) await this.save.flush();
        const { doc, assets, pdf } = await this.save.load(id);
        this.pdfData = pdf;
        this.cutter.clear();
        if (pdf) await this.reader.open(pdf.slice(0)); else await this.reader.close();
        this.begin(doc, assets, id);
      });
      this.notice(t.resumed);
    } catch (err) {
      this.notice(t.errHtml(err?.message || err), true);
    }
  }
  begin(doc, assets, id) {
    this.output.close();
    this.doc = doc;
    this.assets = assets;
    this.undoStack = [];
    this.redoStack = [];
    this.save.begin(id);
    this.showEdit();
    this.editor.open();
    this.save.touch();
  }
  // EDIT
  update(change, focus) {
    this.undoStack.push(this.doc);
    if (this.undoStack.length > USER_SETTINGS.historyLimit) this.undoStack.shift();
    this.redoStack = [];
    this.doc = { ...this.doc, ...change };
    this.afterChange(focus);
  }
  updateBlock(id, change, keep) {
    this.update({ blocks: this.doc.blocks.map((b) => (b.id === id ? { ...b, ...change } : b)) }, keep ? { quiet: id } : { id });
  }
  move(from, to, message) {
    if (!from.length || this.activity.busy) return;
    const before = this.doc;
    to.push(this.doc);
    this.doc = from.pop();
    const old = new Set(before.blocks);
    const changed = this.doc.blocks.find((b) => !old.has(b)) || before.blocks.find((b) => !this.doc.blocks.includes(b));
    if (changed && changed.page !== this.editor.page) this.editor.showPage(changed.page);
    this.afterChange();
    this.notice(message);
  }
  afterChange(focus) {
    this.renderBar();
    this.editor.refresh(focus);
    this.words.refresh();
    this.styles.refresh();
    this.save.touch();
  }
  nextId() {
    return `k${this.doc.seq + 1}`;
  }
  renderBar() {
    UI.byId("btn-undo").disabled = !this.undoStack?.length;
    UI.byId("btn-redo").disabled = !this.redoStack?.length;
    UI.byId("doc-title").value = this.doc?.title || "";
  }
  destroy() {
    for (const [node, name, fn] of this.bindings) node.removeEventListener(name, fn);
    this.editor.destroy();
    this.words.destroy();
    this.styles.destroy();
    this.output.destroy();
    this.activity.destroy();
    this.save.destroy();
    this.reader.destroy();
  }
}
