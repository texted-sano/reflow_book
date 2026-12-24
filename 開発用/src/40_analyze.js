// ===== PAGE ANALYSIS =====
class PageAnalyzer {
  constructor(page) {
    this.page = page;
    this.cfg = USER_SETTINGS.layout;
  }
  prepare() {
    const c = this.cfg;
    const { page } = this;
    const finder = new GraphicFinder(page);
    page.items = this.cleanMarks(page.items);
    const squares = page.shapes.filter((s) => s.kind !== "image" && Math.max(s.w, s.h) < Math.min(s.w, s.h) * 1.4);
    for (const it of page.items) if (/^[0-9０-９]{1,2}$/.test(it.s)) it.mark = squares.some((s) => s.h > it.size * c.markMin && s.h < it.size * c.markMax && Rect.hasCenter(s, it));
    const items = this.attachRefs(this.dropLineCounts(page.items.filter((it) => !it.folio && !it.repeated)));
    this.lines = LineBuilder.build(items, [], this.refs);
    const found = finder.tables(this.lines);
    const loose = found.filter((t) => !t.rows);
    this.tables = found.filter((t) => t.rows);
    for (const t of finder.plainTables(this.lines)) if (![...this.tables, ...loose].some((o) => Rect.overlap(o, t) > 0)) this.tables.push(t);
    const boxes = finder.containers();
    const drawn = finder.figures(boxes, this.tables, this.lines);
    this.figures = drawn.figures;
    for (const t of loose) {
      const near = this.figures.filter((f) => !f.photo && Rect.overlap(f, t) > Math.min(Rect.area(f), Rect.area(t)) * c.figMerge);
      this.figures = this.figures.filter((f) => !near.includes(f) && !Rect.contains(t, f, 2));
      this.figures.push({ ...Rect.unionAll([t, ...near]), loose: true });
    }
    boxes.push(...drawn.frames);
    const outside = boxes.filter((b) => ![...this.tables, ...loose].some((t) => Rect.contains(t, b, 3)));
    const kept = [];
    for (const b of outside) {
      const inner = outside.filter((o) => o !== b && Rect.contains(b, o, 1));
      const own = this.lines.filter((l) => Rect.hasCenter(b, l) && l.w <= b.w * c.lineInBox);
      const outer = outside.some((o) => o !== b && Rect.contains(o, b, 1));
      const text = own.map((l) => l.text).join("");
      if (!own.length) continue;
      const mean = text.length / (own.flatMap((l) => l.text.split("　")).length || 1);
      const hasTable = this.tables.some((t) => Rect.contains(b, t, 2));
      const said = own.filter((l) => /。$/.test(l.text.trim()) && l.text.length >= c.sentenceLine);
      const parts = this.figures.filter((f) => !f.photo && Rect.hasCenter(b, f));
      const sketch = parts.length > 1 && !finder.isPanel(b) && own.filter((l) => l.marked).length < 2 && own.length >= said.length * c.diagramParts && inner.length + parts.length >= c.diagramParts;
      if (!hasTable && mean < c.diagramText && (sketch || (!said.length && inner.length >= c.diagramParts))) { this.figures.push({ x: b.x, y: b.y, w: b.w, h: b.h, diagram: true }); continue; }
      if (own.length === 1 && text.length <= c.labelMax) { if (outer) b.label = true; continue; }
      if (!outer || !kept.length) kept.push(b);
    }
    this.boxes = kept.filter((b) => !this.figures.some((f) => Rect.contains(f, b, 2)) && !kept.some((o) => o !== b && Rect.contains(o, b, 1)));
    this.figures = this.figures.filter((f, i) => !this.figures.some((g, j) => i !== j && Rect.contains(g, f, 1) && (!Rect.contains(f, g, 1) || j < i)));
    this.lines = LineBuilder.build(items.map((it) => { delete it.used; return it; }), this.boxes, this.refs);
    this.joinLeaders();
    this.lines = this.lines.filter((l) => !this.tables.some((t) => Rect.hasCenter(t, l)));
    this.blocks = this.group();
  }
  cleanMarks(items) {
    const c = this.cfg;
    const same = (a, b) => Math.abs(a.base - b.base) < a.size * c.sameBase;
    const badge = (it) => /^[0-9０-９]{1,2}$/.test(it.s.trim());
    const plates = items.filter((it) => it.s === "■" && items.some((o) => o !== it && badge(o) && same(it, o) && Rect.spanX(it, o) > o.w * c.supInside));
    for (const p of plates) for (const o of items) if (badge(o) && same(p, o) && Rect.spanX(p, o) > o.w * c.supInside) o.badge = true;
    const kept = items.filter((it) => !plates.includes(it));
    const near = (it, o) => o !== it && badge(o) && o.font !== it.font && same(it, o) && Math.abs(o.x - it.x - it.w) < it.size * c.supGap;
    return kept.filter((it) => !(/^[A-Za-z0-9]$/.test(it.s) && !it.badge && kept.some((o) => near(it, o))));
  }
  dropLineCounts(items) {
    const c = this.cfg;
    const list = items.filter((it) => !it.vertical && /^[0-9]{1,2}$/.test(it.s.trim()) && Number(it.s) % c.countStep === 0 && Number(it.s) > 0).map((it) => ({ it, n: Number(it.s) }));
    const lined = (a, b) => [0, 0.5, 1].some((k) => Math.abs(a.x + a.w * k - b.x - b.w * k) < c.countShift);
    const pair = (a, b) => {
      const step = (b.it.base - a.it.base) / (b.n - a.n);
      return a !== b && Math.abs(a.n - b.n) === c.countStep && a.it.font === b.it.font && lined(a.it, b.it) && step > c.countMin && step < c.countMax;
    };
    const drop = new Set(list.filter((a) => list.some((b) => pair(a, b))).map((e) => e.it));
    return items.filter((it) => !drop.has(it));
  }
  attachRefs(items) {
    const c = this.cfg;
    this.refs = new Map();
    const loose = items.filter((it) => !it.vertical && !it.ruby && !it.hidden && USER_SETTINGS.refItem.test(it.s.replace(/[\s　]/g, "")));
    const hosts = LineBuilder.build(items.filter((it) => !loose.includes(it) && !it.ruby), []).filter((l) => !l.vertical && l.text.length >= c.refHost);
    const taken = new Set();
    for (const it of loose) {
      const cx = it.x + it.w / 2;
      let best = null;
      if (hosts.some((l) => it.size <= l.size * c.refRatio && Math.abs(l.base - it.base) < l.size * c.refInline && it.x < l.x + l.w + l.size && it.x + it.w > l.x - l.size)) continue;
      for (const l of hosts) {
        if (it.size > l.size * c.refRatio || cx < l.x - l.size / 2 || cx > l.x + l.w + l.size || Math.abs(l.base - it.base) < l.size * c.refInline) continue;
        const gap = it.base > l.base ? it.y - l.base - l.size * (1 - c.ascent) : l.base - l.size * c.ascent - it.y - it.h;
        if (gap < l.size * c.refReach && gap > -l.size && (!best || gap < best.gap)) best = { l, gap };
      }
      if (!best) continue;
      const main = best.l.items[0];
      (this.refs.get(main) || this.refs.set(main, []).get(main)).push(it);
      taken.add(it);
    }
    return items.filter((it) => !taken.has(it));
  }
  joinLeaders() {
    const c = this.cfg;
    const nums = this.lines.filter((l) => !l.vertical && USER_SETTINGS.pageNumber.test(l.text));
    const rows = nums.map((n) => ({ n, right: n.x + n.w, l: this.lines.filter((l) => l !== n && !l.vertical && l.home === n.home && l.x + l.w <= n.x && Math.abs(l.base - n.base) < n.size * c.sameBase).sort((a, b) => b.x + b.w - a.x - a.w)[0] })).filter((r) => r.l);
    const aligned = rows.filter((r) => rows.filter((o) => Math.abs(o.right - r.right) < r.n.size).length >= c.leaderRows);
    for (const { n, l } of aligned) {
      l.chars = l.chars.filter((ch) => !/[….・‥]/.test(ch.c) || !/[….‥]{3,}|・{3,}/.test(l.text)).concat({ c: "　" }, n.chars.map((ch) => ({ ...ch, b: false })));
      l.text = l.chars.map((ch) => ch.c).join("");
      Object.assign(l, Rect.unionAll([l, n]), { entry: true });
    }
    const gone = new Set(aligned.map((r) => r.n));
    const heads = this.lines.filter((l) => !l.vertical && !gone.has(l) && USER_SETTINGS.rowHead.test(l.text.trim())).map((n) => ({ n, l: this.lines.filter((l) => l !== n && !l.vertical && l.home === n.home && l.x > n.x + n.w && l.x - n.x - n.w < n.size * c.headGap && Math.abs(l.base - n.base) < n.size * c.sameBase).sort((a, b) => a.x - b.x)[0] })).filter((r) => r.l);
    for (const { n, l } of heads.filter((r) => heads.filter((o) => Math.abs(o.n.x - r.n.x) < r.n.size && Math.abs(o.l.x - r.l.x) < r.n.size).length >= c.bodyLines)) {
      l.chars = n.chars.concat({ c: "　" }, l.chars);
      l.text = l.chars.map((ch) => ch.c).join("");
      Object.assign(l, Rect.unionAll([l, n]), { entry: true, open: true, bold: false });
      gone.add(n);
    }
    this.lines = this.lines.filter((l) => !gone.has(l));
  }
  group() {
    const c = this.cfg;
    const folios = LineBuilder.build(this.page.items.filter((it) => it.folio), []);
    const blocks = [];
    const list = this.lines.filter((l) => !l.vertical).sort((a, b) => a.base - b.base || a.x - b.x);
    for (const l of list) {
      let best = null;
      for (const b of blocks) {
        const last = b.lines[b.lines.length - 1];
        const lead = l.base - last.base;
        if (b.home !== l.home || lead <= l.size * c.sameBase) continue;
        const size = Math.max(last.size, l.size);
        if (size / Math.min(last.size, l.size) > c.blockSizeRatio) continue;
        if (last.bold !== l.bold && (last.font !== l.font)) { if (last.bold || l.bold) continue; }
        if (lead > size * c.leadMax || (b.lead && lead > b.lead * c.leadGrow)) continue;
        if (Rect.spanX(b, l) < Math.min(b.w, l.w) * c.blockOverlap) continue;
        const runin = this.runinOf(b, l);
        const dx = runin ? 0 : Math.abs(l.x - b.x);
        const centered = Math.abs(l.x + l.w / 2 - (b.x + b.w / 2)) < size * c.centerSlack;
        if (dx > size * c.indentMax && !centered) continue;
        if (!best || lead < best.lead) best = { b, lead, runin };
      }
      if (best) {
        const b = best.b;
        if (best.runin) { for (const o of b.lines) o.inset = true; b.runin = best.runin; }
        b.lines.push(l);
        b.lead = b.lead ? Math.min(b.lead, best.lead) : best.lead;
        Object.assign(b, Rect.unionAll([b, l]));
      } else blocks.push({ x: l.x, y: l.y, w: l.w, h: l.h, home: l.home, lines: [l], lead: 0 });
    }
    const upright = this.lines.filter((l) => l.vertical).sort((a, b) => b.x - a.x || a.y - b.y);
    for (const l of upright) {
      const b = blocks.find((o) => o.vertical && o.home === l.home && Math.abs(o.x - (l.x + l.w)) < l.size * c.columnLead && Rect.spanY(o, l) > 0 && o.size / l.size < c.blockSizeRatio && l.size / o.size < c.blockSizeRatio);
      if (b) { b.lines.push(l); Object.assign(b, Rect.unionAll([b, l])); } else blocks.push({ x: l.x, y: l.y, w: l.w, h: l.h, home: l.home, lines: [l], vertical: true, size: l.size });
    }
    for (const n of blocks.filter((b) => !b.vertical && b.lines.length === 1 && /^[0-9０-９]{1,2}$/.test(b.lines[0].text.trim()))) {
      const l = n.lines[0];
      const mate = blocks.find((b) => b !== n && !b.vertical && b.home === n.home && b.x > n.x && b.x - n.x - n.w < l.size * c.numberGap && b.lines.length <= c.headLines && b.lines[0].size >= l.size * 0.7 && Rect.spanY(b, n) > n.h * c.supInside);
      if (!mate) continue;
      mate.lines[0].chars = l.chars.concat({ c: "　" }, mate.lines[0].chars);
      mate.lines[0].text = mate.lines[0].chars.map((ch) => ch.c).join("");
      Object.assign(mate, Rect.unionAll([mate, n]));
      blocks.splice(blocks.indexOf(n), 1);
    }
    for (const b of blocks.filter((o) => o.runin)) for (const o of blocks) if (o !== b && o.lines.every((l) => b.runin.includes(l))) o.leads = b;
    for (const l of folios) blocks.push({ x: l.x, y: l.y, w: l.w, h: l.h, home: null, lines: [l], lead: 0, folio: true });
    for (const b of blocks) {
      const main = b.lines.reduce((a, l) => (l.text.length > a.text.length ? l : a));
      b.size = main.size;
      b.font = main.font;
      b.bold = b.lines.every((l) => l.bold);
      b.text = b.lines.map((l) => l.text).join("");
    }
    return blocks;
  }
  runinOf(b, l) {
    const c = this.cfg;
    if (b.runin || b.lines.length > c.runinLines || l.x > b.x - l.size * c.indentMax) return null;
    const last = b.lines[b.lines.length - 1];
    if (Math.abs(last.x + last.w - l.x - l.w) > l.size * c.indentMax && last.x + last.w < l.x + l.w) return null;
    const heads = this.lines.filter((o) => !o.vertical && !b.lines.includes(o) && o !== l && o.text.length <= c.runinChars && o.x + o.w <= b.x + 1 && o.x > l.x - l.size && b.x - o.x - o.w < l.size * c.runinGap && o.base > b.y - l.size / 2 && o.base < l.base - l.size / 2 && o.size > l.size * c.refRatio);
    return heads.length ? heads : null;
  }
  growFigures(body) {
    const c = this.cfg;
    for (const f of this.figures.filter((o) => !o.photo)) {
      for (const b of this.blocks) {
        const text = b.text.trim();
        const axis = b.lines.every((l) => USER_SETTINGS.axisLabel.test(l.text.trim()));
        if (b.heading || (b.lines.length > 2 && !axis) || b.size > body.size * c.captionMax || USER_SETTINGS.sentenceEnd.test(text) || b.lines[0].marked) continue;
        const touch = text.length <= c.labelMax && Rect.overlap(f, b) > 0;
        const reach = { x: f.x - b.size * c.axisGap, y: f.y, w: f.w + b.size * c.axisGap * 2, h: f.h + b.size * c.axisGap };
        if (!touch && !(axis && Rect.hasCenter(reach, b))) continue;
        Object.assign(f, Rect.unionAll([f, b]));
      }
    }
  }
  absorbFigureText(body) {
    const c = this.cfg;
    this.growFigures(body);
    for (const f of this.figures) {
      f.texts = [];
      this.blocks = this.blocks.filter((b) => {
        const area = Rect.area(b) || 1;
        if (Rect.overlap(f, b) < area * c.figureTextCover) return true;
        const isBody = b.lines.length >= c.bodyLines && b.size >= body.size * c.bodyMin && b.text.length > c.bodyChars;
        if (isBody && !b.vertical) { f.behind = true; return true; }
        if (f.diagram && !f.title && USER_SETTINGS.figureLabel.test(b.text.trim()) && b.y - f.y < this.page.h * c.titleBand) {
          f.title = b.text.trim();
          const cut = b.y + b.h + c.figurePad * 2 - f.y;
          Object.assign(f, { y: f.y + cut, h: f.h - cut });
          return false;
        }
        const said = b.text.trim();
        if (!f.loose && !b.vertical && said.length >= c.sentenceLine && USER_SETTINGS.sentenceEnd.test(said)) return true;
        if (b.lines[0].marked || (!f.loose && !b.vertical && said.length > 1 && b.size > body.size * c.titleRatio)) return true;
        f.texts.push(said);
        return false;
      });
    }
    this.figures = this.figures.filter((f) => !f.behind || f.h < c.figMin * 2);
  }
}

// ===== DOCUMENT ANALYSIS =====
class BookAnalyzer {
  constructor(pages) {
    this.cfg = USER_SETTINGS.layout;
    this.pages = pages;
    this.markFolios();
    this.markEdges();
    this.parts = pages.map((p) => { const a = new PageAnalyzer(p); a.prepare(); return a; });
  }
  run() {
    this.findBody();
    const labels = this.markFurniture();
    for (const a of this.parts) a.absorbFigureText(this.body);
    this.rankHeadings();
    const flow = [];
    this.parts.forEach((a, i) => flow.push(...new PageFlow(a, this.body, this.levels, i).build()));
    this.joinAcross(flow);
    return { blocks: flow, labels };
  }
  markEdges() {
    const c = this.cfg;
    const inBand = (p, r) => r.x + r.w < p.w * c.edgeBand || r.x > p.w * (1 - c.edgeBand);
    const seen = new Map();
    const keyOf = (r, s) => `${s}|${Math.round(r.x)}|${Math.round(r.y)}|${Math.round(r.w)}`;
    const each = (fn) => this.pages.forEach((p, i) => {
      for (const it of p.items) if (inBand(p, it)) fn(it, keyOf(it, it.s), i);
      for (const s of p.shapes) if (inBand(p, s)) fn(s, keyOf(s, s.kind), i);
    });
    each((r, k, i) => (seen.get(k) || seen.set(k, new Set()).get(k)).add(i));
    each((r, k) => { r.repeated = seen.get(k).size >= c.folioPages; });
    for (const p of this.pages) p.shapes = p.shapes.filter((s) => !s.repeated);
  }
  markFolios() {
    const c = this.cfg;
    const low = this.pages.flatMap((p, i) => p.items.filter((it) => USER_SETTINGS.sectionPage.test(it.s.trim()) && it.y > p.h * (1 - c.bandBottom)).map((it) => ({ it, i })));
    for (const e of low) e.it.folio = new Set(low.filter((o) => Math.abs(o.it.base - e.it.base) < e.it.size * c.sameBase && Math.abs(o.it.size - e.it.size) < 0.5).map((o) => o.i)).size >= c.folioPages;
  }
  findBody() {
    const c = this.cfg;
    const votes = new Map();
    for (const a of this.parts) for (const b of a.blocks) {
      if (b.vertical) continue;
      const key = Math.round(b.size * 2) / 2;
      const long = b.lines.length >= c.bodyLines ? 1 : c.shortVote;
      votes.set(key, (votes.get(key) || 0) + b.text.length * b.size * b.size * long);
    }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0];
    const size = best ? best[0] : c.fallbackSize;
    const fonts = new Map();
    for (const a of this.parts) for (const b of a.blocks) if (Math.abs(b.size - size) < 0.5) fonts.set(b.font, (fonts.get(b.font) || 0) + b.text.length);
    this.body = { size, font: [...fonts].sort((a, b) => b[1] - a[1])[0]?.[0] || "" };
  }
  markFurniture() {
    const c = this.cfg;
    const seen = new Map();
    const votes = new Map();
    const bandOf = (a, r) => (r.y + r.h < a.page.h * c.bandTop ? "top" : r.y > a.page.h * (1 - c.bandBottom) ? "bottom" : "");
    const keyOf = (t) => t.replace(/[\s　0-9０-９]/g, "");
    const rows = this.parts.map((a, i) => a.blocks.filter((b) => b.lines.length === 1 && bandOf(a, b)).map((b) => {
      const text = b.text.trim();
      const m = USER_SETTINGS.pageNumber.exec(text) || USER_SETTINGS.pageNumberHead.exec(text) || USER_SETTINGS.pageNumberTail.exec(text);
      const e = { b, i, band: bandOf(a, b), text, key: keyOf(text), num: m ? { prefix: m[1] || "", n: Number(/[0-9]+$/.exec(m[2].normalize("NFKC"))[0]), label: m[2].normalize("NFKC"), run: /^[0-9]+\D|/.exec(m[2].normalize("NFKC"))[0] } : null, only: USER_SETTINGS.pageNumber.test(text) };
      if (e.num) { const k = `${e.num.prefix}${e.num.run}|${e.num.n - i}|${e.band}`; votes.set(k, (votes.get(k) || 0) + 1); e.vote = k; }
      if (e.key) { const k = `${e.band}|${e.key}`; (seen.get(k) || seen.set(k, new Set()).get(k)).add(i); }
      return e;
    }));
    return this.parts.map((a, i) => {
      const nums = rows[i].filter((e) => e.num && e.b.size < this.body.size * c.furnitureSize).sort((x, y) => !!y.b.folio - !!x.b.folio || votes.get(y.vote) - votes.get(x.vote) || (y.only - x.only) || y.b.size - x.b.size);
      const best = nums.find((e) => votes.get(e.vote) > 1 || e.only);
      const drop = new Set();
      for (const e of rows[i]) {
        const repeated = e.key && seen.get(`${e.band}|${e.key}`).size > 1;
        const isNumber = best && (e === best || (e.only && (e.num.run || e.vote === best.vote || votes.get(e.vote) > 1)));
        const beside = best && e.b.size < this.body.size && Math.abs(e.b.lines[0].base - best.b.lines[0].base) < e.b.size;
        const echo = e.band === "top" && e.b.size < this.body.size && e.key && a.blocks.some((b) => b !== e.b && b.size > e.b.size && b.text.replace(/[\s　0-9０-９]/g, "").includes(e.key));
        if (repeated || isNumber || beside || echo) drop.add(e.b);
      }
      for (const b of a.blocks) {
        const mid = b.x + b.w / 2;
        if (b.text.length <= c.edgeText && b.size < this.body.size && (mid < a.page.w * c.edgeBand || mid > a.page.w * (1 - c.edgeBand))) drop.add(b);
      }
      a.furniture = [...drop];
      a.blocks = a.blocks.filter((b) => !drop.has(b));
      return best ? `${best.num.prefix}${best.num.label}` : "";
    });
  }
  isHeading(b) {
    const c = this.cfg;
    if (b.leads) return true;
    if (b.vertical || b.lines.length > c.headLines || b.text.trim().length > c.headChars) return false;
    if (/[。、，]$/.test(b.text.trim()) || !/[\p{L}\p{N}]/u.test(b.text)) return false;
    if (b.size >= this.body.size * c.headRatio) return true;
    return b.size >= this.body.size * c.headSame && b.font !== this.body.font && b.lines.length === 1 && (b.bold || c.gothic.test(b.font) && !c.gothic.test(this.body.font));
  }
  rankHeadings() {
    const sizes = new Map();
    for (const a of this.parts) for (const b of a.blocks) if (this.isHeading(b)) { b.heading = true; const k = Math.round(b.size); sizes.set(k, (sizes.get(k) || 0) + 1); }
    const steps = [];
    for (const s of [...sizes.keys()].sort((a, b) => b - a)) {
      const last = steps[steps.length - 1];
      if (last && last.min / s < this.cfg.headStep) last.min = s; else steps.push({ min: s });
    }
    const n = steps.length;
    this.levels = (size) => {
      const at = steps.findIndex((s) => size >= s.min - 0.5);
      const rank = at < 0 ? n - 1 : at;
      return n <= 3 ? rank + 1 : rank >= n - 1 ? 3 : rank >= n - 2 ? 2 : 1;
    };
  }
  joinAcross(flow) {
    let last = null;
    for (let i = 0; i < flow.length; i++) {
      const b = flow[i];
      if (b.type === "heading") last = null;
      if (b.type !== "para" || b.box || !b.main) continue;
      if (last && !last.closed && !b.indented && Math.abs(last.size - b.size) < 0.5 && b.regions[0].p - last.regions[last.regions.length - 1].p <= 1) {
        last.text = TextTool.join(last.text, b.text).replace(/\*\*\*\*/g, "");
        last.regions.push(...b.regions);
        last.closed = b.closed;
        flow.splice(i--, 1);
        continue;
      }
      last = b;
    }
  }
}

// ===== READING ORDER =====
class PageFlow {
  constructor(analyzer, body, levels, index) {
    this.a = analyzer;
    this.body = body;
    this.levels = levels;
    this.cfg = USER_SETTINGS.layout;
    this.p = index;
  }
  region(r) {
    const { w, h } = this.a.page;
    const v = (n) => Math.round(n * 1e4) / 1e4;
    const x = Math.max(0, r.x);
    const y = Math.max(0, r.y);
    return { p: this.p, x: v(x / w), y: v(y / h), w: v(Math.min(w - x, r.w) / w), h: v(Math.min(h - y, r.h) / h) };
  }
  build() {
    const units = this.units();
    const { w, h } = this.a.page;
    const spread = w > h * this.cfg.spreadRatio;
    const sides = spread ? [units.filter((u) => u.x + u.w / 2 < w / 2), units.filter((u) => u.x + u.w / 2 >= w / 2)] : [units];
    const out = sides.flatMap((list) => this.order(list));
    for (const f of this.a.furniture) out.push({ type: "para", role: "furniture", hidden: true, text: f.text.trim(), regions: [this.region(f)] });
    return out;
  }
  isBodyText(b) {
    const c = this.cfg;
    this.main ||= this.mainSize();
    const r = b.size / this.main;
    return r >= c.bodyMin && r <= c.headRatio && !b.vertical;
  }
  mainSize() {
    const c = this.cfg;
    const list = this.a.blocks.filter((b) => !b.heading && !b.vertical && !b.home && b.lines.length >= c.bodyLines);
    const fits = (b) => b.size >= this.body.size * c.bodyMin && b.size <= this.body.size * c.headRatio;
    if (!list.length || list.some(fits)) return this.body.size;
    const votes = new Map();
    for (const b of list) { const k = Math.round(b.size * 2) / 2; votes.set(k, (votes.get(k) || 0) + b.w * b.h); }
    return [...votes].sort((x, y) => y[1] - x[1])[0][0];
  }
  units() {
    const c = this.cfg;
    const { blocks, figures, tables, boxes } = this.a;
    const units = [];
    const taken = new Set();
    const figs = [...figures.map((f) => ({ ...f, kind: "figure" })), ...tables.map((t) => ({ ...t, kind: "table" }))];
    const pairs = [];
    for (const f of figs) for (const b of blocks) {
      if (b.heading || b.size > this.body.size * c.captionMax || b.text.trim().length > c.captionChars) continue;
      if (b.lines.length >= c.bodyLines && this.isBodyText(b) && !b.lines[0].marked && !USER_SETTINGS.captionHead.test(b.text.trim())) continue;
      const box = boxes.find((o) => Rect.contains(o, f, 2)) || null;
      if (b.home !== box) continue;
      const em = this.body.size;
      const sx = Rect.spanX(f, b) / Math.min(f.w, b.w);
      const sy = Rect.spanY(f, b) / Math.min(f.h, b.h);
      const below = b.y - (f.y + f.h);
      const above = f.y - (b.y + b.h);
      const side = Math.max(b.x - (f.x + f.w), f.x - (b.x + b.w));
      const marked = USER_SETTINGS.captionHead.test(b.text.trim()) ? c.captionBonus : 0;
      let d = Infinity;
      if (sx > c.captionSpan && below > -em && below < em * c.captionGap) d = Math.max(0, below);
      else if (sx > c.captionSpan && above > -em && above < em * c.captionGap) d = Math.max(0, above) + (f.kind === "table" ? 0 : em * c.captionAbove);
      else if (sy > c.captionSpan && side > -em && side < em * c.captionSide) d = Math.max(0, side) + em * c.captionBeside;
      if (d < Infinity) pairs.push({ f, b, d: d - marked * em });
    }
    for (const { f, b } of pairs.sort((x, y) => x.d - y.d)) {
      f.captions ||= [];
      if (taken.has(b) || f.captions.length >= c.captionBlocks) continue;
      if (f.captions.length && !f.captions.some((o) => Rect.spanX(o, b) > 0 && Math.max(b.y - o.y - o.h, o.y - b.y - b.h) < this.body.size * c.captionGap)) continue;
      taken.add(b);
      f.captions.push(b);
    }
    for (const f of figs) {
      const caps = (f.captions || []).sort((x, y) => x.y - y.y);
      const caption = [f.title, ...caps.map((b) => this.textOf(b).join(""))].filter(Boolean).join("　");
      const grid = f.kind === "table" && f.rows;
      const inner = f.kind === "table" ? f.lines.map((l) => l.text) : f.texts || [];
      const block = grid
        ? { type: "table", rows: f.rows, caption, regions: [this.region(f)] }
        : { type: "figure", alt: "", caption, inner: TextTool.shorten(inner.join(" "), c.innerText), regions: [this.region(this.pad(f))] };
      const all = Rect.unionAll([f, ...caps]);
      units.push({ ...all, home: boxes.find((o) => Rect.contains(o, f, 2)) || null, blocks: [block], float: true, wide: f.w });
    }
    for (const b of blocks) {
      if (taken.has(b)) continue;
      const main = b.heading || this.isBodyText(b);
      const at = b.leads ? { x: b.leads.x, y: b.leads.y - 1, w: b.leads.w, h: 0.5, home: b.leads.home } : { x: b.x, y: b.y, w: b.w, h: b.h, home: b.home };
      units.push({ ...at, blocks: this.toBlocks(b, main), float: !main, heading: !!b.heading, src: b });
    }
    const bodies = blocks.filter((b) => !b.heading && this.isBodyText(b) && b.lines.length >= c.bodyLines);
    for (const u of units) {
      if (!u.float || !u.src || u.blocks.some((b) => b.ref)) continue;
      const col = bodies.find((b) => Rect.spanX(b, u) > b.w * c.inColumn);
      if (col) for (const b of u.blocks) b.type = "para";
    }
    const out = units.filter((u) => !u.home);
    for (const o of boxes) {
      const inside = units.filter((u) => u.home === o);
      if (!inside.length) continue;
      const list = this.titleFirst(this.sortXY(inside)).flatMap((u) => u.blocks);
      const single = inside.length === 1 && (inside[0].heading || (list.length === 1 && list[0].type !== "para" && list[0].type !== "note"));
      if (!single) {
        const id = `b${this.p + 1}-${boxes.indexOf(o) + 1}`;
        for (const b of list) { b.box = id; b.main = false; if (b.type === "note") b.type = "para"; if (b.type === "heading") b.level = 3; }
      }
      out.push({ x: o.x, y: o.y, w: o.w, h: o.h, blocks: list, heading: single && inside[0].heading, float: !(single && inside[0].heading), boxed: true });
    }
    return out;
  }
  titleFirst(units) {
    const at = units.findIndex((u) => u.heading);
    const u = units[at];
    if (at < 1 || !units.slice(0, at).every((o) => o.src && !o.src.vertical && o.src.text.trim().length <= this.cfg.labelMax && u.y - o.y < u.h && o.src.size < u.src.size)) return units;
    return [u, ...units.filter((o) => o !== u)];
  }
  pad(r) {
    const n = this.cfg.figurePad;
    return { x: r.x - n, y: r.y - n, w: r.w + n * 2, h: r.h + n * 2 };
  }
  toBlocks(b, main) {
    const regions = [this.region(b)];
    if (b.heading) return [{ type: "heading", level: this.levels(b.size), text: TextTool.tightenSpacing(this.joinLines(b.lines, false)), regions }];
    const paras = this.paragraphs(b);
    const ends = this.a.blocks.filter((o) => !o.heading && !o.vertical && o.lines.length >= this.cfg.bodyLines && Math.abs(o.size - b.size) < 0.5 && Rect.spanX(o, b) > 0).map((o) => o.x + o.w);
    const lastLine = b.lines[b.lines.length - 1];
    const short = !ends.length || Math.max(...ends) - lastLine.x - lastLine.w > b.size * this.cfg.fullLine;
    return paras.map((p, i) => {
      const text = Markup.fromChars(p.chars).trim();
      const out = { type: main ? "para" : "note", text, regions: [this.region(Rect.unionAll(p.lines))] };
      if (main) Object.assign(out, { main: true, size: b.size, indented: p.indented, closed: i < paras.length - 1 || short || !!p.lines[0].entry || /[。．」）)！？!?]$/.test(p.chars.map((c) => c.c).join("").trim()) });
      else {
        const m = USER_SETTINGS.noteMark.exec(Markup.plain(text));
        if (m) {
          out.ref = m[0].trim();
          out.text = text.replace(/^\*\*([❶-❿①-⑳⓫-⓴➊-➓*＊※0-9０-９]+)\*\*/, "$1");
        }
      }
      return out;
    }).filter((x) => x.text);
  }
  joinLines(lines, bold = true) {
    return lines.reduce((a, l) => TextTool.join(a, Markup.fromChars(bold ? l.chars : l.chars.map((c) => ({ ...c, b: false, sup: false }))).trim()), "");
  }
  textOf(b) {
    return this.paragraphs(b).map((p) => Markup.fromChars(p.chars).trim());
  }
  paragraphs(b) {
    const c = this.cfg;
    if (b.vertical) return this.uprightParagraphs(b);
    const left = Math.min(...b.lines.map((l) => l.x));
    const inset = Math.min(...b.lines.filter((l) => l.inset).map((l) => l.x));
    const right = b.x + b.w;
    const out = [];
    const years = b.lines.filter((l) => this.startsWithYear(l));
    let prev = null;
    for (const l of b.lines) {
      const from = l.inset ? inset : left;
      const indented = !b.vertical && l.x - from > l.size * c.indentMin && l.x - from < l.size * c.indentMax;
      const text = l.text.trim();
      const hanging = prev && b.lines.filter((o) => o.x - left > l.size * c.indentMin).length > b.lines.length * c.hangShare;
      const level = prev && prev.text.length >= c.refHost && Math.abs(prev.x + prev.w - l.x - l.w) < l.size * c.shortEnd && !/[。．？！]$/.test(prev.text.trim());
      const prevShort = prev && !level && right - (prev.x + prev.w) > prev.size * c.shortEnd;
      const prevClosed = prev && /[。．？！」）)]$/.test(prev.text.trim());
      const bullet = USER_SETTINGS.itemHead.test(text);
      const dated = (years.length > 1 && years.includes(l)) || b.lines.some((o) => o.open) && USER_SETTINGS.entryHead.test(text);
      const starts = !prev || bullet || dated || l.entry || (prev.entry && !prev.open) || (hanging ? l.x - left < l.size * c.indentMin && prevShort : indented && !(prev && !prevClosed && !prevShort)) || (prevShort && prevClosed) || (!b.vertical && prevShort && right - left > prev.size * c.listWidth && right - (prev.x + prev.w) > (right - left) * c.listShort);
      if (starts) out.push({ chars: [], lines: [], indented: indented || (b.lines.length === 1 && this.startsInside(b)) });
      const p = out[out.length - 1];
      const tail = p.chars[p.chars.length - 1];
      if (tail && /[A-Za-z0-9,.;:)]/.test(tail.c) && /[A-Za-z0-9(]/.test(text[0]) && !/[0-9]/.test(tail.c + text[0])) p.chars.push({ c: " " });
      p.chars.push(...l.chars);
      p.lines.push(l);
      prev = l;
    }
    return out;
  }
  uprightParagraphs(b) {
    const c = this.cfg;
    const top = Math.min(...b.lines.map((l) => l.y));
    const out = [];
    let prev = null;
    for (const l of b.lines) {
      const short = prev && b.y + b.h - prev.y - prev.h > prev.size * c.shortEnd;
      const inside = l.y - top > l.size * c.indentMin;
      if (!prev || (short && (USER_SETTINGS.sentenceEnd.test(prev.text.trim()) || inside)) || (inside && USER_SETTINGS.sentenceEnd.test(prev.text.trim()))) out.push({ chars: [], lines: [], indented: inside });
      out[out.length - 1].chars.push(...l.chars);
      out[out.length - 1].lines.push(l);
      prev = l;
    }
    return out;
  }
  startsWithYear(l) {
    const at = l.chars.findIndex((ch) => !ch.b);
    return at > 0 && USER_SETTINGS.yearHead.test(l.chars.slice(0, at).map((ch) => ch.c).join("").trim());
  }
  startsInside(b) {
    const same = this.a.blocks.filter((o) => o !== b && !o.vertical && Math.abs(o.size - b.size) < 0.5 && Rect.spanX(o, b) > 0 && o.lines.length > 1);
    const near = same.sort((x, y) => Math.abs(x.y - b.y) - Math.abs(y.y - b.y))[0];
    return !!near && b.x - near.x > b.size * this.cfg.indentMin;
  }
  order(units) {
    const main = this.sortXY(units.filter((u) => !u.float));
    const floats = units.filter((u) => u.float).sort((a, b) => a.y - b.y || a.x - b.x);
    if (!main.length) return this.sortXY(floats).flatMap((u) => u.blocks);
    const slots = main.map(() => []);
    const head = [];
    const text = main.map((u) => u.blocks.map((b) => Markup.plain(b.text || "")).join("\n"));
    const sup = main.map((u) => u.blocks.map((b) => [...(b.text || "").matchAll(/\^([^^]+)\^/g)].map((m) => m[1])).flat());
    let prev = null;
    let title = [];
    for (const f of floats) {
      const first = f.blocks[0];
      const label = USER_SETTINGS.figureLabel.exec(Markup.plain(first.caption || first.text || ""));
      const refs = f.blocks.map((b) => b.ref).filter(Boolean);
      let at = -1;
      const chained = refs.length && prev?.refs.length && Rect.spanX(prev.f, f) > 0;
      if (refs.length) at = main.findIndex((u, i) => !u.heading && refs.some((r) => sup[i].includes(r) || (!/^[0-9]/.test(r) && text[i].includes(r))));
      if (at < 0 && label) at = main.findIndex((u, i) => !u.heading && text[i].includes(label[0].trim()));
      if (at < 0 && chained) at = prev.at;
      const lone = !refs.length && first.type === "note" && f.blocks.length === 1 && first.text.length <= this.cfg.labelMax;
      if (at < 0) at = this.placeByPosition(f, main);
      if (lone) { title.push(f); continue; }
      const put = [...title.filter((t) => Rect.spanX(t, f) > 0), f];
      title.filter((t) => !put.includes(t)).forEach((t) => this.slot(slots, head, this.placeByPosition(t, main), [t]));
      title = [];
      this.slot(slots, head, at, put);
      prev = { f, refs, at };
    }
    for (const t of title) this.slot(slots, head, this.placeByPosition(t, main), [t]);
    return [...head, ...main.flatMap((u, i) => [u, ...slots[i]])].flatMap((u) => u.blocks);
  }
  slot(slots, head, at, list) {
    (at < 0 ? head : slots[at]).push(...list);
  }
  placeByPosition(f, main) {
    let at = -1;
    main.forEach((u, i) => {
      const inFlow = Rect.spanX(u, f) > Math.min(u.w, f.w) * this.cfg.flowShare;
      const above = inFlow ? u.y + u.h / 2 <= f.y + f.h * 0.2 : u.y <= f.y + this.body.size;
      if (above) at = i;
    });
    if (at < 0) return -1;
    const u = main[at];
    const next = main[at + 1];
    const beside = u.heading && next && f.y + f.h > next.y;
    while (beside && at < main.length - 1 && main[at].heading) at++;
    return at;
  }
  sortXY(units) {
    if (units.length < 2) return units;
    const cut = (axis) => {
      const size = axis === "y" ? "h" : "w";
      const list = [...units].sort((a, b) => a[axis] - b[axis]);
      const groups = [[list[0]]];
      let end = list[0][axis] + list[0][size];
      for (const u of list.slice(1)) {
        if (u[axis] >= end - this.body.size * this.cfg.cutSlack) groups.push([u]); else groups[groups.length - 1].push(u);
        end = Math.max(end, u[axis] + u[size]);
      }
      return groups;
    };
    const cols = cut("x");
    if (cols.length > 1 && cols.every((g) => g.some((u) => u.src?.lines.length >= this.cfg.bodyLines))) return cols.flatMap((g) => this.sortXY(g));
    const rows = cut("y");
    if (rows.length > 1) {
      const bands = [];
      for (const r of rows) {
        const last = bands[bands.length - 1];
        if (last && r.length > 1 && last.length > 1) last.push(...r); else bands.push([...r]);
      }
      if (bands.length > 1) return bands.flatMap((g) => this.sortXY(g));
      return rows.flatMap((g) => this.sortXY(g));
    }
    if (cols.length > 1) return cols.flatMap((g) => this.sortXY(g));
    return [...units].sort((a, b) => a.y - b.y || a.x - b.x);
  }
}
