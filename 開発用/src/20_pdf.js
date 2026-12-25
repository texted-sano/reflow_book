// ===== PDF READER =====
class EmbeddedCMapReaderFactory {
  static table() {
    EmbeddedCMapReaderFactory.cache ||= JSON.parse(UI.byId("pdfjs-cmaps").textContent);
    return EmbeddedCMapReaderFactory.cache;
  }
  async fetch({ name }) {
    const b64 = EmbeddedCMapReaderFactory.table()[name];
    if (!b64) throw new Error(`CMap not found: ${name}`);
    return { cMapData: PdfReader.base64ToBytes(b64), compressionType: 1 };
  }
}

class PdfReader {
  constructor() {
    this.workerUrl = URL.createObjectURL(new Blob([UI.byId("pdfjs-worker-src").textContent], { type: "text/javascript" }));
    pdfjsLib.GlobalWorkerOptions.workerSrc = this.workerUrl;
    this.worker = new Worker(this.workerUrl);
    pdfjsLib.GlobalWorkerOptions.workerPort = this.worker;
    this.doc = null;
    this.renderTasks = new WeakMap();
  }
  static base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  static fontName(raw) {
    return String(raw || "").replace(/^[A-Z]{6}\+/, "").replace(USER_SETTINGS.cmapSuffix, "");
  }
  async open(arrayBuffer) {
    await this.close();
    this.doc = await pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      CMapReaderFactory: EmbeddedCMapReaderFactory,
      useWorkerFetch: false,
      isEvalSupported: false
    }).promise;
    this.fingerprint = this.doc.fingerprints?.[0] || "";
    this.fontById = new Map();
    return this.doc.numPages;
  }
  async close() {
    const doc = this.doc;
    this.doc = null;
    try { await doc?.destroy(); } catch (_) { }
  }
  async readPages(from, to, onProgress, isCancelled) {
    const pages = [];
    for (let n = from; n <= to; n++) {
      pages.push(await this.readPage(n));
      onProgress?.(n - from + 1, to - from + 1);
      await new Promise((r) => setTimeout(r, 0));
      if (isCancelled?.()) throw Object.assign(new Error("cancelled"), { cancelled: true });
    }
    return pages;
  }
  async readPage(n) {
    const page = await this.doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const ops = await page.getOperatorList();
    const raw = content.items.filter((it) => typeof it.str === "string" && it.str.length);
    for (const id of new Set(raw.map((it) => it.fontName))) if (id && !this.fontById.has(id)) this.fontById.set(id, this.describeFont(page, id, content.styles[id]));
    const items = [];
    const stats = { chars: 0, japanese: 0, garbled: 0, ruby: 0, vertical: 0 };
    for (const it of raw) {
      const item = this.toItem(it, content.styles[it.fontName], view);
      if (!item) continue;
      for (const ch of item.s) {
        const cp = ch.codePointAt(0);
        if (!ch.trim()) continue;
        stats.chars++;
        if (cp === 0xfffd || (cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000) stats.garbled++;
        else if (TextTool.hasJapanese(ch)) stats.japanese++;
        if (item.vertical) stats.vertical++;
      }
      if (item.x + item.w > 0 && item.x < view.width && item.y + item.h > 0 && item.y < view.height) items.push(item);
    }
    const kept = PdfReader.dropTwins(await this.dropUnseen(page, items));
    stats.ruby = PdfReader.markRuby(kept);
    const shapes = new ShapeReader(view).read(ops);
    page.cleanup();
    return { n, w: view.width, h: view.height, items: kept, shapes, stats };
  }
  toItem(it, style, view) {
    const m = pdfjsLib.Util.transform(view.transform, it.transform);
    const size = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]) || 1;
    const wide = (Math.hypot(m[0], m[1]) || size) / size;
    const s = TextTool.fixGlyphs(it.str);
    if (!s.trim()) return null;
    const vertical = !!style?.vertical;
    const turned = !vertical && Math.abs(m[1]) > Math.abs(m[0]) * USER_SETTINGS.layout.tilt;
    const font = this.fontById.get(it.fontName);
    const base = { s, size, font: font.name, bold: font.bold, vertical, turned, hidden: !!it.invisible, ruby: false, wide, pitch: 0 };
    if (vertical) return { ...base, s: s.trim(), x: m[4] - size / 2, y: m[5], w: size, h: it.height || size * s.length, base: m[5] };
    if (turned) {
      const len = it.width || size;
      const up = m[1] < 0;
      return { ...base, s: s.trim(), x: m[4] - size, y: up ? m[5] - len : m[5], w: size, h: len, base: m[5] };
    }
    const chars = [...s];
    const total = chars.reduce((a, c) => a + TextTool.charWidth(c), 0) || 1;
    const unit = (it.width || 0) / total;
    if (chars.length > 1 && chars.every((c) => TextTool.charWidth(c) === 1)) base.pitch = unit / (size * wide);
    let lead = 0;
    while (lead < chars.length && !chars[lead].trim()) lead++;
    let tail = chars.length;
    while (tail > lead && !chars[tail - 1].trim()) tail--;
    const widthOf = (list) => list.reduce((a, c) => a + TextTool.charWidth(c), 0) * unit;
    return { ...base, s: chars.slice(lead, tail).join(""), x: m[4] + widthOf(chars.slice(0, lead)), y: m[5] - size * USER_SETTINGS.layout.ascent, w: widthOf(chars.slice(lead, tail)), h: size, base: m[5] };
  }
  describeFont(page, id, style) {
    let raw = "";
    if (page.commonObjs.has(id)) {
      const f = page.commonObjs.get(id);
      raw = f?.name || f?.fallbackName || "";
    }
    const name = PdfReader.fontName(raw) || style?.fontFamily || id;
    return { name, bold: USER_SETTINGS.boldFont.test(name) };
  }
  async dropUnseen(page, items) {
    const cfg = USER_SETTINGS.layout;
    const viewport = page.getViewport({ scale: cfg.probeScale });
    this.probe ||= document.createElement("canvas");
    const { probe } = this;
    probe.width = Math.ceil(viewport.width);
    probe.height = Math.ceil(viewport.height);
    const g = probe.getContext("2d", { willReadFrequently: true });
    await page.render({ canvasContext: g, viewport }).promise;
    const { data, width, height } = g.getImageData(0, 0, probe.width, probe.height);
    return items.filter((it) => {
      if (it.hidden) return true;
      const y0 = Math.max(0, Math.floor(it.y * cfg.probeScale));
      const y1 = Math.min(height, Math.ceil((it.y + it.h) * cfg.probeScale));
      const parts = Math.max(1, Math.round(it.w / it.size));
      let seen = 0;
      for (let i = 0; i < parts; i++) {
        const x0 = Math.max(0, Math.floor((it.x + (it.w * i) / parts) * cfg.probeScale));
        const x1 = Math.min(width, Math.ceil((it.x + (it.w * (i + 1)) / parts) * cfg.probeScale));
        const min = [255, 255, 255];
        const max = [0, 0, 0];
        for (let y = y0; y < y1; y++) for (let p = (y * width + x0) * 4, e = (y * width + x1) * 4; p < e; p += 4) for (let k = 0; k < 3; k++) {
          const v = data[p + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
        if (max.some((v, k) => v - min[k] > cfg.inkContrast)) seen++;
      }
      return seen >= parts * cfg.seenShare;
    });
  }
  static dropTwins(items) {
    const cfg = USER_SETTINGS.layout;
    const seen = new Map();
    const covered = (a, i) => items.slice(i + 1).some((b) => a.s !== b.s && !a.vertical && !b.vertical && USER_SETTINGS.sectionPage.test(a.s) && USER_SETTINGS.sectionPage.test(b.s) && Math.abs(a.base - b.base) < a.size * cfg.twinShift && Rect.spanX(a, b) > a.w * cfg.coveredShare);
    return items.filter((it, i) => {
      if (covered(it, i)) return false;
      const list = seen.get(it.s) || seen.set(it.s, []).get(it.s);
      const twin = list.some((o) => Math.abs(o.x - it.x) < it.size * cfg.twinShift && Math.abs(o.base - it.base) < it.size * cfg.twinShift && Math.abs(o.size - it.size) < it.size * cfg.twinShift);
      if (!twin) list.push(it);
      return !twin;
    });
  }
  static markRuby(items) {
    const cfg = USER_SETTINGS.ruby;
    const bases = items.filter((it) => !it.turned && !it.hidden && [...it.s].some(TextTool.isKanji));
    let count = 0;
    for (const it of items) {
      if (it.turned || !TextTool.isKana(it.s.replace(/[\s　]/g, ""))) continue;
      const base = bases.find((b) => {
        if (b === it || b.vertical !== it.vertical || it.size > b.size * cfg.ratio) return false;
        const pad = b.size * cfg.overhang;
        if (it.vertical) {
          const shift = it.x + it.w / 2 - (b.x + b.w / 2);
          return it.y < b.y + b.h + pad && it.y + it.h > b.y - pad && shift > b.size * cfg.minRise && shift < b.size * cfg.maxRise;
        }
        const rise = b.base - it.base;
        return it.x < b.x + b.w + pad && it.x + it.w > b.x - pad && rise > b.size * cfg.minRise && rise < b.size * cfg.maxRise;
      });
      if (base) { it.ruby = true; count++; }
    }
    for (const it of items.filter((o) => o.ruby && !o.vertical && TextTool.isKatakana(o.s))) {
      if (items.some((o) => o.ruby && !o.vertical && !TextTool.isKatakana(o.s) && Math.abs(o.x - it.x) < cfg.secondShift && it.y > o.y && it.y - o.y < it.size * cfg.secondReach)) it.hidden = true;
    }
    const shown = items.filter((o) => o.ruby && !o.vertical && !o.hidden);
    for (const it of shown) {
      const gap = (a, b) => Math.abs(b.y - a.y - a.h);
      const over = bases.find((b) => !b.vertical && Rect.spanX(b, it) > 0 && gap(b, it) < it.size * cfg.secondGap);
      const own = over && TextTool.isKatakana(it.s) && Math.abs(over.x - it.x) < cfg.secondShift;
      const under = over && !own && bases.some((b) => !b.vertical && Rect.spanX(b, it) > 0 && gap(it, b) < it.size * cfg.secondGap);
      if (over && !under && shown.some((r) => r !== it && Rect.spanX(r, it) > 0 && gap(r, over) < it.size * cfg.secondGap)) it.hidden = true;
    }
    return count;
  }
  async renderTo(canvas, n, scale) {
    const page = await this.doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const limit = Math.sqrt(USER_SETTINGS.maxCanvasPixels / (base.width * base.height));
    const viewport = page.getViewport({ scale: Math.min(scale, limit) });
    const prev = this.renderTasks.get(canvas);
    if (prev) { prev.cancel(); await prev.promise.catch(() => {}); }
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const task = page.render({ canvasContext: canvas.getContext("2d"), viewport, intent: document.hidden ? "print" : "display" });
    this.renderTasks.set(canvas, task);
    try {
      await task.promise;
      return viewport.scale;
    } catch (err) {
      if (err?.name === "RenderingCancelledException") return 0;
      throw err;
    }
  }
  async paintList(n) {
    const page = await this.doc.getPage(n);
    page._intentStates.set(PdfReader.HOLD, { operatorList: { lastChunk: true }, renderTasks: new Set([{ completed: Promise.resolve(), cancel() {} }]) });
    const list = await page.getOperatorList({ intent: "print" });
    const shapes = new ShapeReader(page.getViewport({ scale: 1 })).read(list, true);
    const masked = [];
    const groups = [];
    list.fnArray.forEach((fn, i) => {
      if (fn === pdfjsLib.OPS.beginGroup) groups.push(!!list.argsArray[i][0]?.smask);
      masked[i] = groups.includes(true);
      if (fn === pdfjsLib.OPS.endGroup) groups.pop();
    });
    return { page, list, shapes: shapes.filter((s) => !masked[s.at]) };
  }
  static HOLD = "figure-cutter";
  release({ page }) {
    page._intentStates.delete(PdfReader.HOLD);
    page.cleanup();
  }
  async renderPart({ page, list }, r, scale, drop) {
    const viewport = page.getViewport({ scale, offsetX: -r.x * scale, offsetY: -r.y * scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(r.w * scale));
    canvas.height = Math.max(1, Math.round(r.h * scale));
    const task = page.render({ canvasContext: canvas.getContext("2d"), viewport, intent: "print" });
    if (drop.size) for (const state of page._intentStates.values()) for (const job of state.renderTasks || []) if (job.task === task) job.operatorList = PdfReader.without(list, drop);
    await task.promise;
    return canvas;
  }
  static without(list, drop) {
    const { OPS } = pdfjsLib;
    const out = { fnArray: [], argsArray: [], lastChunk: true, separateAnnots: list.separateAnnots };
    const add = (fn, args) => { out.fnArray.push(fn); out.argsArray.push(args); };
    let mode = 0;
    const modes = [];
    list.fnArray.forEach((fn, i) => {
      const args = list.argsArray[i];
      if (fn === OPS.save || fn === OPS.paintFormXObjectBegin || fn === OPS.beginGroup) modes.push(mode);
      if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd || fn === OPS.endGroup) mode = modes.pop() ?? 0;
      if (fn === OPS.setTextRenderingMode) mode = args[0];
      if (!drop.has(i)) add(fn, args);
      else if (fn === OPS.showText || fn === OPS.showSpacedText) { add(OPS.setTextRenderingMode, [3]); add(fn, args); add(OPS.setTextRenderingMode, [mode]); }
      else if ([OPS.fill, OPS.eoFill, OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(fn)) add(OPS.endPath, null);
    });
    return out;
  }
  destroy() {
    this.close();
    this.worker.terminate();
    URL.revokeObjectURL(this.workerUrl);
  }
}

// ===== SHAPES =====
class ShapeReader {
  constructor(view) {
    this.view = view;
    this.base = view.transform;
  }
  static box(m, x0, y0, x1, y1) {
    const p = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const xs = p.map((q) => q[0]);
    const ys = p.map((q) => q[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  read(list, texts = false) {
    const OPS = pdfjsLib.OPS;
    const T = pdfjsLib.Util.transform;
    const page = { x: 0, y: 0, w: this.view.width, h: this.view.height };
    let s = { m: this.base, clip: page, fill: "#000000", stroke: "#000000", line: 1, alpha: 1, t: ShapeReader.TEXT };
    const stack = [];
    const out = [];
    let now = 0;
    let path = null;
    let clipNext = false;
    const push = (kind, rect, extra) => {
      const pad = kind === "stroke" ? 0.01 : 0;
      const r = Rect.intersect({ x: rect.x - pad, y: rect.y - pad, w: rect.w + pad * 2, h: rect.h + pad * 2 }, s.clip);
      if (r) out.push({ kind, ...r, at: now, ...extra });
    };
    const done = () => {
      if (clipNext && path) s = { ...s, clip: Rect.intersect(path.rect, s.clip) || { x: 0, y: 0, w: 0, h: 0 } };
      clipNext = false;
      path = null;
    };
    const paint = (fill, stroke) => {
      if (path && s.alpha > 0) {
        const extra = { curves: path.curves, segs: path.segs };
        if (fill) for (const r of path.parts) push("fill", r, { color: s.fill, ...extra });
        if (stroke) for (const r of path.parts) push("stroke", r, { color: s.stroke, line: s.line, ...extra });
      }
      done();
    };
    const hex = (a) => (typeof a?.[0] === "string" ? a[0] : `#${[...a].slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`);
    const image = () => push("image", ShapeReader.box(s.m, 0, 0, 1, 1));
    for (let i = 0; i < list.fnArray.length; i++) {
      const a = list.argsArray[i];
      now = i;
      if (texts) s = this.text(list.fnArray[i], a, s, push);
      switch (list.fnArray[i]) {
        case OPS.save: stack.push(s); break;
        case OPS.restore: s = stack.pop() || s; break;
        case OPS.transform: s = { ...s, m: T(s.m, a) }; break;
        case OPS.paintFormXObjectBegin:
          stack.push(s);
          if (a[0]) s = { ...s, m: T(s.m, a[0]) };
          if (a[1]) s = { ...s, clip: Rect.intersect(ShapeReader.box(s.m, ...a[1]), s.clip) || { x: 0, y: 0, w: 0, h: 0 } };
          break;
        case OPS.paintFormXObjectEnd: s = stack.pop() || s; break;
        case OPS.setLineWidth: s = { ...s, line: a[0] }; break;
        case OPS.setFillRGBColor: s = { ...s, fill: hex(a) }; break;
        case OPS.setStrokeRGBColor: s = { ...s, stroke: hex(a) }; break;
        case OPS.setFillColorN: s = { ...s, fill: "pattern" }; break;
        case OPS.setGState: for (const [k, v] of a[0]) if (k === "ca") s = { ...s, alpha: v }; else if (k === "LW") s = { ...s, line: v }; break;
        case OPS.constructPath: path = this.path(a, s.m, path); break;
        case OPS.clip: case OPS.eoClip: clipNext = true; break;
        case OPS.endPath: done(); break;
        case OPS.fill: case OPS.eoFill: paint(true, false); break;
        case OPS.stroke: case OPS.closeStroke: paint(false, true); break;
        case OPS.fillStroke: case OPS.eoFillStroke: case OPS.closeFillStroke: case OPS.closeEOFillStroke: paint(true, true); break;
        case OPS.shadingFill: push("fill", s.clip, { color: "pattern", curves: 0, segs: 4 }); break;
        case OPS.paintImageXObject: case OPS.paintInlineImageXObject: image(); break;
        case OPS.paintImageMaskXObject: image(); break;
        case OPS.paintImageXObjectRepeat: case OPS.paintImageMaskXObjectRepeat: case OPS.paintImageMaskXObjectGroup: case OPS.paintInlineImageXObjectGroup: push("image", s.clip); break;
      }
    }
    return out;
  }
  static TEXT = { size: 1, m: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0, lead: 0, gap: 0, word: 0, wide: 1, rise: 0 };
  text(fn, a, s, push) {
    const OPS = pdfjsLib.OPS;
    const { t } = s;
    const set = (v) => ({ ...s, t: { ...t, ...v } });
    const move = (x, y, v) => set({ ...v, x: t.lx + x, y: t.ly + y, lx: t.lx + x, ly: t.ly + y });
    switch (fn) {
      case OPS.beginText: return set({ m: ShapeReader.TEXT.m, x: 0, y: 0, lx: 0, ly: 0 });
      case OPS.setFont: return set({ size: a[1] });
      case OPS.setTextMatrix: return set({ m: [...a], x: 0, y: 0, lx: 0, ly: 0 });
      case OPS.moveText: return move(a[0], a[1]);
      case OPS.setLeadingMoveText: return move(a[0], a[1], { lead: a[1] });
      case OPS.setLeading: return set({ lead: -a[0] });
      case OPS.nextLine: return move(0, t.lead);
      case OPS.setCharSpacing: return set({ gap: a[0] });
      case OPS.setWordSpacing: return set({ word: a[0] });
      case OPS.setHScale: return set({ wide: a[0] / 100 });
      case OPS.setTextRise: return set({ rise: a[0] });
      case OPS.showText: case OPS.showSpacedText: {
        const tall = a[0].some((g) => g?.vmetric);
        const run = a[0].reduce((n, g) => n + (typeof g === "number" ? (-g * t.size) / 1000 : ((tall ? -Math.abs(g.vmetric?.[0] || g.width) : g.width) * t.size) / 1000 + (tall ? -1 : 1) * (t.gap + (g.isSpace ? t.word : 0))), 0);
        const [dx, dy] = tall ? [0, run] : [run * t.wide, 0];
        const [wx, wy] = tall ? [t.size / 2, 0] : [0, t.size * USER_SETTINGS.layout.ascent];
        const m = pdfjsLib.Util.transform(s.m, t.m);
        push("text", ShapeReader.box(m, t.x - (tall ? wx : 0), t.y + t.rise, t.x + dx + wx, t.y + t.rise + dy + wy), { s: a[0].map((g) => g?.unicode ?? "").join("").trim() });
        return set({ x: t.x + dx, y: t.y + dy });
      }
      default: return s;
    }
  }
  path([ops, c], m, prev) {
    const OPS = pdfjsLib.OPS;
    const res = prev || { parts: [], curves: 0, segs: 0, rect: null };
    let cur = null;
    let at = 0;
    const add = (x, y) => {
      const px = m[0] * x + m[2] * y + m[4];
      const py = m[1] * x + m[3] * y + m[5];
      if (!cur) cur = { x0: px, y0: py, x1: px, y1: py };
      cur.x0 = Math.min(cur.x0, px); cur.y0 = Math.min(cur.y0, py);
      cur.x1 = Math.max(cur.x1, px); cur.y1 = Math.max(cur.y1, py);
    };
    const flush = () => {
      if (cur) res.parts.push({ x: cur.x0, y: cur.y0, w: cur.x1 - cur.x0, h: cur.y1 - cur.y0 });
      cur = null;
    };
    for (const op of ops) {
      if (op === OPS.rectangle) {
        flush();
        add(c[at], c[at + 1]); add(c[at] + c[at + 2], c[at + 1] + c[at + 3]);
        at += 4; res.segs += 4;
        flush();
      } else if (op === OPS.moveTo) { flush(); add(c[at], c[at + 1]); at += 2; }
      else if (op === OPS.lineTo) { add(c[at], c[at + 1]); at += 2; res.segs++; }
      else if (op === OPS.curveTo) { for (let k = 0; k < 3; k++) add(c[at + k * 2], c[at + k * 2 + 1]); at += 6; res.curves++; }
      else if (op === OPS.curveTo2 || op === OPS.curveTo3) { for (let k = 0; k < 2; k++) add(c[at + k * 2], c[at + k * 2 + 1]); at += 4; res.curves++; }
    }
    flush();
    for (const r of res.parts) res.rect = res.rect ? Rect.union(res.rect, r) : r;
    return res;
  }
}

class Rect {
  static intersect(a, b) {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const w = Math.min(a.x + a.w, b.x + b.w) - x;
    const h = Math.min(a.y + a.h, b.y + b.h) - y;
    return w >= 0 && h >= 0 ? { x, y, w, h } : null;
  }
  static union(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  }
  static unionAll(list) {
    const r = list.reduce((a, b) => Rect.union(a, b));
    return { x: r.x, y: r.y, w: r.w, h: r.h };
  }
  static area(r) {
    return r.w * r.h;
  }
  static overlap(a, b) {
    const r = Rect.intersect(a, b);
    return r ? r.w * r.h : 0;
  }
  static contains(outer, inner, pad = 0) {
    return inner.x >= outer.x - pad && inner.y >= outer.y - pad && inner.x + inner.w <= outer.x + outer.w + pad && inner.y + inner.h <= outer.y + outer.h + pad;
  }
  static hasCenter(outer, r) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;
  }
  static spanX(a, b) {
    return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  }
  static spanY(a, b) {
    return Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  }
}
