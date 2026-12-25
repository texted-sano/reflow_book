// ===== LINES =====
class LineBuilder {
  static build(items, containers, refs) {
    const cfg = USER_SETTINGS.layout;
    const pool = items.filter((it) => !it.ruby && !it.hidden);
    const flat = pool.filter((it) => !it.vertical && !it.turned).sort((a, b) => b.size - a.size || a.base - b.base || a.x - b.x);
    const lines = [];
    const home = (r) => LineBuilder.homeOf(r, containers);
    const rows = [];
    const small = [];
    const anchors = flat.filter((it) => {
      const tiny = (o) => it.size < o.size * (it.s.length > cfg.supChars ? cfg.supMin : cfg.supLeast);
      const host = flat.find((o) => o !== it && !tiny(o) && (it.size < o.size * cfg.supRatio || (it.size < o.size && Math.abs(it.base - o.base) >= it.size * cfg.sameBase)) && Rect.spanY(it, o) > it.h * cfg.supInside && it.x + it.w > o.x - o.size * cfg.supGap && it.x < o.x + o.w + o.size * cfg.supGap && home(o) === home(it));
      if (host) small.push({ it, host });
      return !host;
    });
    for (const it of anchors.sort((a, b) => a.base - b.base || a.x - b.x)) {
      const row = rows.find((r) => Math.abs(r.base - it.base) < Math.min(r.size, it.size) * cfg.sameBase);
      if (row) row.items.push(it);
      else rows.push({ base: it.base, size: it.size, items: [it] });
    }
    const base = (it) => { const s = small.find((x) => x.it === it); return s ? base(s.host) : it; };
    for (const { it, host } of small) {
      const raised = it.base < host.base - it.size * cfg.supRise && USER_SETTINGS.raisedMark.test(it.s);
      rows.find((r) => r.items.includes(base(host)))?.items.push({ ...it, small: true, sup: raised });
    }
    for (const row of rows) {
      let cur = null;
      for (const it of row.items.sort((a, b) => a.x - b.x)) {
        const last = cur?.items[cur.items.length - 1];
        const taken = last ? cur.items.flatMap((i) => refs?.get(i) || []).filter((m) => m.x + m.w / 2 > last.x + last.w - m.size && m.x + m.w / 2 < it.x + m.size && Math.abs(m.base - it.base) < it.size * cfg.refInline).reduce((a, m) => a + m.w, 0) : 0;
        const gap = last ? it.x - (last.x + last.w) - taken : 0;
        const size = last ? Math.max(last.size, it.size) : 0;
        const blank = last && /[（(]$/.test(last.s) && /^[）)]/.test(it.s) && last.font === it.font;
        const fits = blank || last && gap < size * cfg.wordGap && (it.small || last.small || size / Math.min(last.size, it.size) < cfg.lineSizeRatio) && cur.home === home(it) && !(gap > size * cfg.familyGap && last.font !== it.font && last.font.split("-")[0] !== it.font.split("-")[0] && !it.small && !last.small);
        if (!fits) lines.push((cur = { items: [], home: home(it) }));
        cur.items.push(it);
      }
    }
    const built = lines.map((l) => LineBuilder.finish(l, items, refs));
    return built.concat(LineBuilder.vertical(items, containers));
  }
  static homeOf(r, containers) {
    let best = null;
    for (const c of containers) if (Rect.hasCenter(c, r) && r.w <= c.w * 1.05 && (!best || Rect.area(c) < Rect.area(best))) best = c;
    return best;
  }
  static finish(line, all, refs) {
    const cfg = USER_SETTINGS.layout;
    const chars = [];
    const list = line.items.sort((a, b) => a.x - b.x);
    let prev = null;
    for (const it of list) {
      const unit = it.w / ([...it.s].reduce((a, c) => a + TextTool.charWidth(c), 0) || 1);
      let at = it.x;
      const own = [...it.s].map((c) => { const w = TextTool.charWidth(c) * unit; at += w; return { c, x: at - w, w, b: it.bold, sup: !!(it.sup || it.mark), size: it.size }; });
      const fresh = own.filter((n) => !chars.some((o) => o.c === n.c && Math.abs(o.x - n.x) < it.size * cfg.twinChar));
      if (!fresh.some((n) => n.c.trim())) continue;
      if (prev) {
        const gap = it.x - (prev.x + prev.w);
        const latin = /[A-Za-z0-9,.]$/.test(prev.s) && /^[A-Za-z0-9]/.test(it.s);
        if (gap > it.size * (latin ? cfg.latinSpace : cfg.blankGap)) chars.push({ c: latin ? " " : "　", x: prev.x + prev.w, w: gap, auto: !latin });
      }
      chars.push(...fresh);
      prev = it;
    }
    const box = Rect.unionAll(list);
    const marks = refs ? list.flatMap((i) => refs.get(i) || []).sort((a, b) => a.x - b.x) : [];
    for (const m of marks) LineBuilder.putRef(chars, m);
    const styles = new Map();
    const styleOf = (i) => `${Math.round(i.size * 2)}|${i.font}`;
    const plain = list.filter((i) => !USER_SETTINGS.sectionPage.test(i.s));
    for (const i of plain.length ? plain : list) styles.set(styleOf(i), (styles.get(styleOf(i)) || 0) + i.s.length * i.size);
    const top = Math.max(...styles.values());
    const main = list.find((i) => styles.get(styleOf(i)) === top);
    const l = { ...box, base: main.base, size: main.size, font: main.font, bold: list.filter((i) => !i.sup).every((i) => i.bold), chars, home: line.home, vertical: false, items: list, marked: !!list[0].badge || !!list[0].mark };
    LineBuilder.attachRuby(l, all);
    l.chars = chars.filter((c, i) => {
      const [p, n] = [chars[i - 1], chars[i + 1]];
      if (c.auto) return !p?.ruby && !n?.ruby && !USER_SETTINGS.tightChar.test((p?.c || "") + (n?.c || ""));
      return c.keep || c.c !== " " || !p || !n || (/[!-~]/.test(p.c) && /[!-~]/.test(n.c));
    });
    l.text = l.chars.map((c) => c.c).join("");
    return l;
  }
  static putRef(chars, m) {
    const right = m.x + m.w - m.size / 4;
    let at = chars.length;
    while (at > 0 && (chars[at - 1].x + chars[at - 1].w / 2 > right)) at--;
    while (at < chars.length && chars[at].sup) at++;
    const badge = USER_SETTINGS.refBadge.test(m.s.trim());
    const prev = chars[at - 1];
    const gap = prev?.sup && (badge || prev.badge) ? [{ c: " ", x: m.x, w: 0, keep: true }] : [];
    chars.splice(at, 0, ...gap, ...[...m.s.trim()].map((c) => ({ c, x: m.x, w: 0, b: false, sup: true, badge, away: m.away, size: m.size })));
  }
  static attachRuby(l, all) {
    const cfg = USER_SETTINGS.ruby;
    const own = all.filter((r) => r.ruby && !r.used && !r.hidden && !r.vertical && l.base - r.base >= l.size * cfg.minRise && l.base - r.base <= l.size * cfg.maxRise && Rect.spanX(l, r) > 0);
    LineBuilder.putRuby(l.chars, own, l.size, "x", "w");
  }
  static putRuby(chars, rubies, size, at, len) {
    const cfg = USER_SETTINGS.ruby;
    const mid = (c) => c[at] + c[len] / 2;
    const slack = size * cfg.slack;
    const long = (r) => (at === "y" ? Math.min(r.h, r.w * r.s.length) : r.w);
    const share = (c, r) => Math.min(c[at] + c[len], r[at] + long(r)) - Math.max(c[at], r[at]);
    const groups = [];
    for (const r of rubies.sort((a, b) => a[at] - b[at])) {
      const near = chars.filter((c) => TextTool.isKanji(c.c) && share(c, r) > -slack);
      let hit = near.filter((c) => mid(c) > r[at] - slack && mid(c) < r[at] + long(r) + slack);
      if (!hit.length && near.reduce((sum, c) => sum + Math.max(0, share(c, r)), 0) > long(r) * cfg.onKanji) hit = near.filter((c) => share(c, r) > slack);
      if (!hit.length) continue;
      const last = groups[groups.length - 1];
      const same = last && last.hit.some((c) => hit.includes(c));
      const all = [...new Set([...(same ? last.hit : []), ...hit])].sort((a, b) => a[at] - b[at]);
      const from = chars.indexOf(all[0]);
      if (all.some((c, i) => chars[from + i] !== c || c.ruby)) continue;
      const text = r.s.replace(/[\s　]/g, "");
      if (!same) groups.push({ hit: all, text, rubies: [r] });
      else if (at === "y" || Math.abs(last.rubies[0].base - r.base) < r.size * cfg.level) Object.assign(last, { hit: all, text: last.text + text, rubies: [...last.rubies, r] });
    }
    for (const { hit, text, rubies: own } of groups) {
      const ruby = { text };
      for (const c of hit) c.ruby = ruby;
      for (const r of own) r.used = true;
    }
  }
  static vertical(items, containers) {
    const cfg = USER_SETTINGS.layout;
    const rule = USER_SETTINGS.ruby;
    const out = [];
    const upright = items.filter((i) => i.vertical && !i.ruby && !i.hidden).sort((a, b) => b.x + b.w / 2 - a.x - a.w / 2 || a.y - b.y);
    const columns = [];
    for (const it of upright.sort((a, b) => a.y - b.y)) {
      const home = LineBuilder.homeOf(it, containers);
      const col = columns.find((o) => o.home === home && Math.abs(o.x + o.w / 2 - it.x - it.w / 2) < it.size * cfg.columnShift && it.y - o.y - o.h < it.size * cfg.columnGap && it.y > o.y && Math.max(o.size, it.size) / Math.min(o.size, it.size) < cfg.lineSizeRatio);
      if (col) { col.items.push(it); Object.assign(col, Rect.unionAll([col, it])); } else columns.push({ x: it.x, y: it.y, w: it.w, h: it.h, size: it.size, home, items: [it] });
    }
    for (const o of columns) {
      const chars = o.items.flatMap((it) => { const step = it.h / ([...it.s].length || 1); return [...it.s].map((c, i) => ({ c, x: it.x, w: it.w, y: it.y + step * i, h: step, b: it.bold })); });
      const middle = (r) => r.x + r.w / 2 - o.x - o.w / 2;
      LineBuilder.putRuby(chars, items.filter((r) => r.vertical && r.ruby && !r.used && !r.hidden && middle(r) >= o.size * rule.minRise && middle(r) <= o.size * rule.maxRise), o.size, "y", "h");
      const first = o.items[0];
      out.push({ x: o.x, y: o.y, w: o.w, h: o.h, base: first.base, size: o.size, font: first.font, bold: o.items.every((i) => i.bold), chars, text: chars.map((c) => c.c).join(""), home: o.home, vertical: true });
    }
    for (const it of items.filter((i) => i.turned && !i.ruby && !i.hidden)) {
      out.push({ x: it.x, y: it.y, w: it.w, h: it.h, base: it.base, size: it.size, font: it.font, bold: it.bold, chars: [...it.s].map((c) => ({ c, x: it.x, w: it.w, b: it.bold })), text: it.s, home: LineBuilder.homeOf(it, containers), vertical: true });
    }
    return out;
  }
}

// ===== GRAPHICS =====
class GraphicFinder {
  constructor(page) {
    this.page = page;
    this.cfg = USER_SETTINGS.layout;
  }
  isWhite(s) {
    return /^#(f[c-f]){3}$/i.test(s.color || "");
  }
  containers() {
    const c = this.cfg;
    const { w, h, items, shapes } = this.page;
    const found = [];
    for (const s of shapes) {
      if (s.kind === "image" || s.w < c.boxMinW || s.h < c.boxMinH || s.w * s.h > w * h * c.pageFill) continue;
      if (s.kind === "fill" && this.isWhite(s) && !found.some((f) => Rect.contains(f, s, 2))) continue;
      if (s.segs > c.boxMaxSegs || s.curves > c.boxMaxCurves) continue;
      const same = found.find((f) => Rect.contains(f, s, c.boxMerge) && Rect.contains(s, f, c.boxMerge));
      if (!same) found.push({ x: s.x, y: s.y, w: s.w, h: s.h, color: s.color });
    }
    return found.filter((f) => items.some((it) => Rect.hasCenter(f, it)));
  }
  isPanel(s) {
    const c = this.cfg;
    const { w, h, shapes } = this.page;
    return s.w * s.h > w * h * c.titleBand && shapes.some((o) => o.kind === "image" && o.w >= c.imageMin * 2 && o.h >= c.imageMin * 2 && Rect.area(o) < Rect.area(s) * c.pageFill && Rect.contains(s, o, 3));
  }
  rules() {
    const c = this.cfg;
    const hs = [];
    const vs = [];
    for (const s of this.page.shapes) {
      if (s.kind === "image") continue;
      const thinH = s.h <= c.ruleThick && s.w >= c.ruleMin;
      const thinV = s.w <= c.ruleThick && s.h >= c.ruleMin;
      if (thinH) hs.push({ x0: s.x, x1: s.x + s.w, y: s.y + s.h / 2, thin: true });
      else if (thinV) vs.push({ y0: s.y, y1: s.y + s.h, x: s.x + s.w / 2, thin: true });
      else if (s.segs <= 5 && !s.curves && !this.isPanel(s) && s.w >= c.ruleMin && s.h >= c.ruleMin / 2 && s.w * s.h < this.page.w * this.page.h * c.pageFill && !this.isWhite(s)) {
        hs.push({ x0: s.x, x1: s.x + s.w, y: s.y }, { x0: s.x, x1: s.x + s.w, y: s.y + s.h });
        vs.push({ y0: s.y, y1: s.y + s.h, x: s.x }, { y0: s.y, y1: s.y + s.h, x: s.x + s.w });
      }
    }
    return { hs, vs };
  }
  tables(lines) {
    const c = this.cfg;
    const { hs, vs } = this.rules();
    if (hs.length + vs.length > c.ruleMax) return [];
    const nodes = [...hs.map((r) => ({ h: true, r })), ...vs.map((r) => ({ h: false, r }))];
    const parent = nodes.map((_, i) => i);
    const root = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const t = c.ruleTouch;
    hs.forEach((a, i) => {
      vs.forEach((b, j) => {
        if (b.x >= a.x0 - t && b.x <= a.x1 + t && a.y >= b.y0 - t && a.y <= b.y1 + t) parent[root(i)] = root(hs.length + j);
      });
      hs.forEach((b, j) => { if (j > i && Math.abs(a.y - b.y) < t && b.x0 <= a.x1 + t && a.x0 <= b.x1 + t) parent[root(i)] = root(j); });
    });
    vs.forEach((a, i) => vs.forEach((b, j) => { if (j > i && Math.abs(a.x - b.x) < t && b.y0 <= a.y1 + t && a.y0 <= b.y1 + t) parent[root(hs.length + i)] = root(hs.length + j); }));
    const groups = new Map();
    nodes.forEach((n, i) => { const k = root(i); (groups.get(k) || groups.set(k, []).get(k)).push(n); });
    const out = [];
    for (const g of groups.values()) {
      const gh = g.filter((n) => n.h).map((n) => n.r);
      const gv = g.filter((n) => !n.h).map((n) => n.r);
      const ys = GraphicFinder.levels(gh.map((r) => r.y), c.levelGap);
      const xs = GraphicFinder.levels(gv.map((r) => r.x), c.levelGap);
      if (ys.length < 3 || xs.length < 3) continue;
      const table = this.grid(xs, ys, gh, gv, lines);
      if (table) out.push(table);
    }
    for (let i = 0; i < out.length; i++) for (let j = out.length - 1; j > i; j--) {
      const [a, b] = [out[i], out[j]];
      const near = Math.min(Math.abs(a.y + a.h - b.y), Math.abs(b.y + b.h - a.y)) < c.boxMerge;
      if (a.rows || b.rows || !near || Math.abs(a.x - b.x) > c.boxMerge || Math.abs(a.w - b.w) > c.boxMerge) continue;
      out[i] = { ...Rect.union(a, b), rows: null, lines: [...a.lines, ...b.lines] };
      out.splice(j, 1);
    }
    return out;
  }
  static levels(values, gap) {
    const out = [];
    for (const v of values.sort((a, b) => a - b)) {
      const last = out[out.length - 1];
      if (last && v - last.max < gap) { last.max = v; last.list.push(v); } else out.push({ max: v, list: [v] });
    }
    return out.map((l) => l.list.reduce((a, b) => a + b, 0) / l.list.length);
  }
  grid(xs, ys, hs, vs, lines) {
    const c = this.cfg;
    const cols = xs.length - 1;
    const rows = ys.length - 1;
    const covered = (segs, a, b) => {
      const need = (b - a) * c.edgeCover;
      return segs.reduce((n, [p, q]) => n + Math.max(0, Math.min(q, b) - Math.max(p, a)), 0) >= need;
    };
    const hEdge = (r, k) => covered(hs.filter((h) => Math.abs(h.y - ys[r]) < c.levelGap).map((h) => [h.x0, h.x1]), xs[k], xs[k + 1]);
    const vEdge = (r, k) => covered(vs.filter((v) => Math.abs(v.x - xs[k]) < c.levelGap).map((v) => [v.y0, v.y1]), ys[r], ys[r + 1]);
    const id = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, k) => r * cols + k));
    const swap = (from, to) => id.forEach((row) => row.forEach((v, k) => { if (v === from) row[k] = to; }));
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      if (k && !vEdge(r, k)) swap(id[r][k], id[r][k - 1]);
      if (r && !hEdge(r, k)) swap(id[r][k], id[r - 1][k]);
    }
    const cells = new Map();
    id.forEach((row, r) => row.forEach((v, k) => {
      const e = cells.get(v) || cells.set(v, { r0: r, r1: r, k0: k, k1: k, n: 0 }).get(v);
      e.r0 = Math.min(e.r0, r); e.r1 = Math.max(e.r1, r); e.k0 = Math.min(e.k0, k); e.k1 = Math.max(e.k1, k); e.n++;
    }));
    const rect = { x: xs[0], y: ys[0], w: xs[cols] - xs[0], h: ys[rows] - ys[0] };
    const inside = lines.filter((l) => Rect.hasCenter(rect, l));
    if (cells.size < c.tableMinCells || !inside.length) return null;
    const loose = Rect.area(rect) > this.page.w * this.page.h * c.looseTable || [...hs, ...vs].filter((r) => r.thin).length < c.thinRules ? null : { ...rect, rows: null, lines: inside };
    const list = [];
    for (const e of cells.values()) {
      if (e.n !== (e.r1 - e.r0 + 1) * (e.k1 - e.k0 + 1)) return loose;
      const box = { x: xs[e.k0], y: ys[e.r0], w: xs[e.k1 + 1] - xs[e.k0], h: ys[e.r1 + 1] - ys[e.r0] };
      const own = inside.filter((l) => Rect.hasCenter(box, l)).sort((a, b) => a.base - b.base || a.x - b.x);
      if (own.some((l) => l.x < box.x - l.size || l.x + l.w > box.x + box.w + l.size)) return loose;
      list.push({ ...e, lines: own });
    }
    if (list.filter((e) => e.lines.length).length < list.length * c.tableFilled) return null;
    const boldRow = list.filter((e) => e.r0 === 0).every((e) => e.lines.every((l) => l.bold));
    const table = Array.from({ length: rows }, (_, r) => list.filter((e) => e.r0 === r).sort((a, b) => a.k0 - b.k0).map((e) => ({
      t: GraphicFinder.cellText(e.lines),
      cs: e.k1 - e.k0 + 1,
      rs: e.r1 - e.r0 + 1,
      h: r === 0 && boldRow
    })));
    return { ...rect, rows: table, lines: inside };
  }
  plainTables(lines) {
    const c = this.cfg;
    const rows = [];
    for (const l of lines.filter((o) => !o.vertical).flatMap((o) => GraphicFinder.pieces(o, c.plainGap)).filter((o) => o.chars.length <= c.plainCell).sort((a, b) => a.base - b.base)) {
      const row = rows.find((r) => Math.abs(r.base - l.base) < l.size * c.sameBase);
      if (row) row.list.push(l); else rows.push({ base: l.base, size: l.size, list: [l] });
    }
    const out = [];
    let run = [];
    const close = () => {
      if (run.length >= c.plainRows) {
        const span = Rect.unionAll(run.flatMap((r) => r.list));
        for (const r of run) r.list = r.full.filter((l) => Rect.hasCenter(span, l));
        const cols = [];
        for (const l of run.flatMap((r) => r.list).sort((a, b) => a.x - b.x)) {
          const col = cols.find((k) => l.x < k.x1 - l.size * c.plainGap && l.x + l.w > k.x0 + l.size * c.plainGap);
          if (col) { col.x0 = Math.min(col.x0, l.x); col.x1 = Math.max(col.x1, l.x + l.w); } else cols.push({ x0: l.x, x1: l.x + l.w });
        }
        const all = [...new Set(run.flatMap((r) => r.list.map((p) => p.line)))];
        const area = Rect.unionAll(all);
        const at = (r, k) => r.list.filter((l) => l.x < k.x1 - l.size * c.plainGap && l.x + l.w > k.x0 + l.size * c.plainGap);
        const other = lines.some((l) => !all.includes(l) && Rect.hasCenter(area, l));
        const last = run.map((r) => GraphicFinder.cellText(at(r, cols[cols.length - 1]))).filter(Boolean);
        const contents = last.every((t, i) => USER_SETTINGS.pageNumber.test(t) && (!i || +t >= +last[i - 1]));
        if (!other && !contents && cols.length >= c.plainCols && run.flatMap((r) => r.list).length >= run.length * cols.length * c.plainFill) {
          out.push({ ...area, lines: all, rows: run.map((r, i) => cols.map((k) => ({ t: GraphicFinder.cellText(at(r, k)), cs: 1, rs: 1, h: i === 0 }))) });
        }
      }
      run = [];
    };
    for (const r of rows) {
      const last = run[run.length - 1];
      const near = last && r.base - last.base < r.size * c.plainLead;
      const shared = last && r.list.filter((l) => last.list.some((o) => Rect.spanX(o, l) > 0));
      if (r.list.length < 2) { if (last && near && Rect.spanX(Rect.unionAll(last.list), r.list[0]) > 0) close(); continue; }
      if (last && (!near || shared.length < 2)) close();
      run.push({ ...r, full: r.list, list: run.length ? shared : r.list });
    }
    close();
    return out;
  }
  static pieces(l, gap) {
    const out = [];
    for (const c of l.chars) {
      const last = out[out.length - 1];
      if (c.auto || !c.c.trim()) continue;
      if (last && c.x - last.x - last.w < l.size * gap) { last.chars.push(c); last.w = Math.max(last.w, c.x + c.w - last.x); } else out.push({ ...l, x: c.x, w: c.w, chars: [c], line: l });
    }
    return out;
  }
  static cellText(lines) {
    return lines.reduce((a, l) => TextTool.join(a, Markup.fromChars(l.chars.map((c) => ({ ...c, b: false }))).trim()), "");
  }
  figures(containers, tables, lines) {
    const c = this.cfg;
    const { w, h, shapes } = this.page;
    const pageArea = w * h;
    const prose = lines.filter((l) => l.text.length >= c.sentenceLine);
    const span = w > h * c.spreadRatio ? w / 2 : w;
    const sizes = lines.flatMap((l) => Array(l.text.length).fill(l.size)).sort((a, b) => a - b);
    const common = sizes[Math.floor(sizes.length / 2)] || c.fallbackSize;
    const framed = (s) => photos.some((p) => Rect.contains(p, s, c.frameSlack) && Rect.contains(s, p, c.frameSlack));
    const onEdge = (s) => s.x + s.w / 2 < w * c.edgeBand || s.x + s.w / 2 > w * (1 - c.edgeBand);
    const proseIn = (r) => prose.filter((l) => Rect.hasCenter(r, l));
    const photos = shapes.filter((s) => s.kind === "image" && s.w >= c.imageMin * 2 && s.h >= c.imageMin * 2);
    const backdrop = (s) => {
      const own = proseIn(s).filter((l) => !photos.some((p) => p !== s && Rect.area(p) < Rect.area(s) * c.pageFill && Rect.hasCenter(p, l)));
      return own.length >= c.backdropLines || lines.some((l) => !l.vertical && l.text.length >= c.titleChars && l.size > common * c.titleRatio && Rect.hasCenter(s, l)) || (own.length > 0 && photos.some((p) => p !== s && Rect.area(p) < Rect.area(s) * c.pageFill && Rect.contains(s, p, 3)));
    };
    const tooBig = (r) => Rect.area(r) > pageArea * c.pageFill && lines.filter((l) => l.text.length >= c.diagramText && Rect.hasCenter(r, l)).length >= c.bodyLines;
    const inTable = (s) => tables.some((t) => Rect.contains(t, s, 3));
    const isBox = (s) => containers.some((b) => Rect.contains(b, s, c.boxMerge) && Rect.contains(s, b, c.boxMerge));
    const images = [];
    const cell = c.gridCell;
    const cols = Math.ceil(w / cell) + 1;
    const rows = Math.ceil(h / cell) + 1;
    const grid = new Uint8Array(cols * rows);
    const mark = (r, pad) => {
      const x0 = Math.max(0, Math.floor((r.x - pad) / cell));
      const x1 = Math.min(cols - 1, Math.floor((r.x + r.w + pad) / cell));
      const y0 = Math.max(0, Math.floor((r.y - pad) / cell));
      const y1 = Math.min(rows - 1, Math.floor((r.y + r.h + pad) / cell));
      for (let y = y0; y <= y1; y++) grid.fill(1, y * cols + x0, y * cols + x1 + 1);
    };
    const inks = [];
    for (const s of shapes) {
      if ((s.w * s.h > pageArea * c.pageFill && (s.kind !== "image" || tooBig(s))) || inTable(s)) continue;
      if (s.kind === "image") {
        if (s.w >= c.imageMin && s.h >= c.imageMin && !backdrop(s)) images.push(s);
        continue;
      }
      if (this.isWhite(s) || isBox(s) || framed(s) || (onEdge(s) && s.h > c.boxMinH)) continue;
      if (s.kind === "fill" && s.segs <= 5 && !s.curves && (s.w > span * c.inkMaxSpan || s.h > h * c.inkMaxSpan)) continue;
      if (Rect.area(s) > pageArea * c.titleBand && (s.segs <= c.dashMax || s.curves <= c.dashMax && s.segs <= c.dashMax * 2) && backdrop(s)) continue;
      const rule = (s.h <= c.ruleThick && s.w > c.ruleLong) || (s.w <= c.ruleThick && s.h > c.ruleLong);
      if (rule || (s.w > span * c.inkMaxSpan && s.h < c.boxMinH * 2)) continue;
      inks.push(s);
      mark(s, c.inkPad);
    }
    const comps = GraphicFinder.components(grid, cols, rows).map((r) => ({ x: r.x * cell, y: r.y * cell, w: r.w * cell, h: r.h * cell }));
    const drawn = [];
    const frames = [];
    for (const r of comps) {
      if (r.w < c.drawMin || r.h < c.drawMin) continue;
      const own = inks.filter((s) => Rect.contains(r, s, 1));
      if (own.length < c.drawParts) continue;
      const tight = Rect.unionAll(own);
      const inside = lines.filter((l) => Rect.hasCenter(tight, l));
      const edge = (s) => Math.min(s.x - tight.x, tight.x + tight.w - s.x - s.w, s.y - tight.y, tight.y + tight.h - s.y - s.h) < c.ruleThick && Math.min(s.w, s.h) < c.dashMax;
      if (inside.length && own.every(edge)) { frames.push(tight); continue; }
      const letters = inside.reduce((a, l) => a + l.text.length, 0);
      if (inside.length >= c.bodyLines && letters / inside.length > c.sentence) continue;
      const textArea = lines.filter((l) => Rect.hasCenter(tight, l)).reduce((a, l) => a + l.w * l.h, 0);
      if (textArea > Rect.area(tight) * c.drawTextMax) continue;
      drawn.push(tight);
    }
    const merged = [];
    for (const r of [...images.map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h, photo: true })), ...drawn.filter((r) => Rect.area(r) < pageArea * c.pageFill || !images.some((i) => Rect.contains(r, i, 1)))]) if (!tooBig(r)) merged.push(r);
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < merged.length && !changed; i++) for (let j = i + 1; j < merged.length; j++) {
        const o = Rect.overlap(merged[i], merged[j]);
        if (o > Math.min(Rect.area(merged[i]), Rect.area(merged[j])) * (!merged[i].photo !== !merged[j].photo ? c.photoMerge : c.figMerge) && !tooBig(Rect.union(merged[i], merged[j])) && proseIn(Rect.union(merged[i], merged[j])).length < c.backdropLines + Math.max(proseIn(merged[i]).length, proseIn(merged[j]).length)) {
          merged[i] = { ...Rect.union(merged[i], merged[j]), photo: merged[i].photo || merged[j].photo };
          merged.splice(j, 1);
          changed = true;
          break;
        }
      }
    }
    const clear = (r, own) => Rect.area(r) < pageArea * c.joinArea * span / w && !merged.some((m) => m.photo && Rect.overlap(m, r) > 0)
      && !lines.some((l) => Rect.hasCenter(r, l) && !own.some((o) => Rect.hasCenter(o, l)) && (l.marked || l.text.length >= c.diagramText || USER_SETTINGS.sentenceEnd.test(l.text)));
    for (let i = 0; i < merged.length; i++) for (let j = i + 1; j < merged.length; j++) {
      const [a, b] = [merged[i], merged[j]];
      const reach = { x: a.x - c.joinGap, y: a.y - c.joinGap, w: a.w + c.joinGap * 2, h: a.h + c.joinGap * 2 };
      if (a.photo || b.photo || !Rect.intersect(reach, b) || !clear(Rect.union(a, b), [a, b])) continue;
      merged[i] = Rect.union(a, b);
      merged.splice(j, 1);
      i = -1;
      break;
    }
    return { figures: merged.filter((r) => r.w >= c.figMin && r.h >= c.figMin), frames };
  }
  static components(grid, cols, rows) {
    const out = [];
    const stack = [];
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] !== 1) continue;
      let x0 = cols, x1 = 0, y0 = rows, y1 = 0;
      stack.push(i);
      grid[i] = 2;
      while (stack.length) {
        const p = stack.pop();
        const x = p % cols;
        const y = (p - x) / cols;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (const q of [x ? p - 1 : -1, x < cols - 1 ? p + 1 : -1, p - cols, p + cols]) if (q >= 0 && q < grid.length && grid[q] === 1) { grid[q] = 2; stack.push(q); }
      }
      out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    return out;
  }
}
