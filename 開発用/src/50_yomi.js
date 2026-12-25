// ===== MORPH ANALYZER =====
class MorphAnalyzer {
  constructor() {
    this.ready = null;
  }
  load() {
    this.ready ||= (async () => {
      const bytes = PdfReader.base64ToBytes(UI.byId("morph-dict").textContent.trim());
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
      this.build(new Uint8Array(await new Response(stream).arrayBuffer()));
    })();
    return this.ready;
  }
  build(data) {
    const utf8 = new TextDecoder();
    const headSize = new DataView(data.buffer, data.byteOffset).getUint32(0, true);
    const head = JSON.parse(utf8.decode(data.subarray(4, 4 + headSize)));
    let at = 4 + headSize;
    const [text, counts, ids, costs, matrix, readings] = head.sizes.map((n) => data.subarray(at, (at += n)));
    const int16 = (part) => {
      const half = part.length / 2;
      const out = new Int16Array(half);
      for (let i = 0; i < half; i++) out[i] = part[i] | (part[half + i] << 8);
      return out;
    };
    this.size = head.n;
    this.ids = int16(ids);
    this.costs = int16(costs);
    this.matrix = int16(matrix);
    this.posOf = head.lidpos.map((i) => head.pos[i] || "");
    this.readings = utf8.decode(readings).split("\n");
    this.basic = MorphAnalyzer.basicWords();
    this.basicSet = Object.fromEntries(this.basic);
    this.extra = new Map();
    for (const [w, r] of [...this.basic, ...USER_SETTINGS.yomi.words]) (this.extra.get(w[0]) || this.extra.set(w[0], []).get(w[0])).push([w, r]);
    this.unknown = {};
    for (const [kind, id, cost] of head.unk) (this.unknown[kind] ||= []).push([id, cost]);
    this.words = new Map();
    this.longest = new Map();
    let prev = "";
    let offset = 0;
    utf8.decode(text).split("\n").forEach((line, i) => {
      const word = prev.slice(0, line.charCodeAt(0) - 48) + line.slice(1);
      this.words.set(word, offset * 256 + counts[i]);
      if ((this.longest.get(word[0]) || 0) < word.length) this.longest.set(word[0], word.length);
      offset += counts[i];
      prev = word;
    });
  }
  static basicWords() {
    const { basic, provinces, provinceTail } = USER_SETTINGS.yomi;
    const read = (line) => line.split(" ").map((x) => x.split("="));
    return new Map([...basic.flatMap(read), ...read(provinces).map(([w, r]) => [w + provinceTail[0], r + provinceTail[1]])].map(([w, r]) => [ReadingMaker.usual(w), r]));
  }
  readingAt(k) {
    while (this.readings[k] === "=") k--;
    return this.readings[k];
  }
  static kindOf(ch) {
    if (/[〇一二三四五六七八九十百千万億兆]/.test(ch)) return "KANJINUMERIC";
    if (/[一-鿿㐀-䶿豈-﫿々〆ヶ]/.test(ch)) return "KANJI";
    if (/[ァ-ヺー]/.test(ch)) return "KATAKANA";
    if (/[ぁ-ゟ]/.test(ch)) return "HIRAGANA";
    if (/[0-9０-９]/.test(ch)) return "NUMERIC";
    if (/[A-Za-zÀ-ɏ]/.test(ch)) return "ALPHA";
    return "SYMBOL";
  }
  nodesAt(text, i) {
    const out = [];
    const ch = text[i];
    const max = Math.min(text.length - i, this.longest.get(ch) || 0);
    for (let n = 1; n <= max; n++) {
      const hit = this.words.get(text.slice(i, i + n));
      if (hit === undefined) continue;
      const count = hit % 256;
      const from = (hit - count) / 256;
      for (let k = from; k < from + count; k++) out.push({ start: i, end: i + n, id: this.ids[k], cost: this.costs[k], k });
    }
    for (const [w, r] of this.extra.get(ch) || []) if (text.startsWith(w, i)) out.push({ start: i, end: i + w.length, id: USER_SETTINGS.yomi.wordId, cost: USER_SETTINGS.yomi.wordCost, k: -1, r });
    const kind = MorphAnalyzer.kindOf(ch);
    const dense = kind === "KANJI" || kind === "HIRAGANA" || kind === "KANJINUMERIC";
    const lengths = new Set();
    if (!dense || !out.length) {
      if (dense || kind === "KATAKANA") lengths.add(1);
      let n = 1;
      while (!dense && kind !== "SYMBOL" && i + n < text.length && MorphAnalyzer.kindOf(text[i + n]) === kind) n++;
      lengths.add(n);
    }
    for (const n of lengths) for (const [id, cost] of this.unknown[kind]) out.push({ start: i, end: i + n, id, cost, k: -1 });
    return out;
  }
  analyze(text, cuts) {
    const ends = Array.from({ length: text.length + 1 }, () => []);
    ends[0].push({ start: 0, end: 0, id: 0, total: 0, prev: null });
    for (let i = 0; i < text.length; i++) {
      if (!ends[i].length) continue;
      const whole = this.nodesAt(text, i);
      const fit = cuts ? whole.filter((n) => !cuts.some((c) => c > n.start && c < n.end)) : whole;
      const stop = fit.length ? 0 : Math.min(...cuts.filter((c) => c > i));
      for (const node of fit.length ? fit : this.nodesAt(text.slice(0, stop), i)) {
        this.link(node, ends[i]);
        ends[node.end].push(node);
      }
    }
    const last = this.link({ start: text.length, end: text.length, id: 0, cost: 0 }, ends[text.length]);
    const tokens = [];
    for (let n = last.prev; n && n.prev; n = n.prev) tokens.unshift({ s: text.slice(n.start, n.end), start: n.start, end: n.end, pos: this.posOf[n.id], r: n.k < 0 ? n.r || "" : this.readingAt(n.k) });
    return tokens;
  }
  link(node, before) {
    node.total = Infinity;
    node.prev = null;
    for (const p of before) {
      const total = p.total + this.matrix[p.id * this.size + node.id] + node.cost;
      if (total < node.total) { node.total = total; node.prev = p; }
    }
    return node;
  }
}

// ===== NUMBERS =====
class NumberReader {
  static value(s) {
    if (/^[0-9０-９,，]+$/.test(s)) return Number(s.normalize("NFKC").replace(/,/g, ""));
    const digit = (c) => "〇一二三四五六七八九".indexOf(c);
    if ([...s].every((c) => digit(c) >= 0)) return Number([...s].map(digit).join(""));
    let total = 0, block = 0, n = 0;
    for (const c of s) {
      const d = digit(c);
      if (d >= 0) { n = d; continue; }
      const unit = { 十: 10, 百: 100, 千: 1000 }[c];
      if (unit) { block += (n || 1) * unit; n = 0; continue; }
      total += (block + n || 1) * { 万: 1e4, 億: 1e8, 兆: 1e12 }[c];
      block = n = 0;
    }
    return total + block + n;
  }
  static read(v) {
    const d = USER_SETTINGS.yomi.digits;
    if (v === 0) return "れい";
    let out = "";
    for (const [unit, name] of [[1e12, "ちょう"], [1e8, "おく"], [1e4, "まん"], [1, ""]]) {
      const n = Math.floor(v / unit) % 10000;
      if (!n) continue;
      let t = "";
      const k = Math.floor(n / 1000), h = Math.floor(n / 100) % 10, j = Math.floor(n / 10) % 10, i = n % 10;
      if (k) t += k === 1 ? (unit > 1 && unit !== 1e4 ? "いっせん" : unit === 1e4 ? "いっせん" : "せん") : { 3: "さんぜん", 8: "はっせん" }[k] || `${d[k]}せん`;
      if (h) t += h === 1 ? "ひゃく" : { 3: "さんびゃく", 6: "ろっぴゃく", 8: "はっぴゃく" }[h] || `${d[h]}ひゃく`;
      if (j) t += j === 1 ? "じゅう" : `${d[j]}じゅう`;
      if (i) t += d[i];
      if (unit === 1e12) t = t.replace(/いち$/, "いっ").replace(/はち$/, "はっ").replace(/じゅう$/, "じゅっ");
      out += t + name;
    }
    return out;
  }
  static withCounter(v, counter) {
    const y = USER_SETTINGS.yomi;
    const special = y.special[counter]?.[v];
    if (special) return { whole: special };
    const c = y.counters[counter];
    if (!c) return null;
    const [base, kind] = c;
    const last = v % 10;
    let num = NumberReader.read(v);
    let tail = base;
    const tens = last === 0 && v > 0;
    const hundred = tens && v % 100 === 0;
    const small = v % 10000 !== 0;
    const swap = (from, to) => { num = num.replace(new RegExp(`${from}$`), to); };
    const voiced = (map) => base.replace(/^./, (h) => map[h] || h);
    const P = { は: "ぱ", ひ: "ぴ", ふ: "ぷ", へ: "ぺ", ほ: "ぽ" };
    const B = { は: "ば", ひ: "び", ふ: "ぶ", へ: "べ", ほ: "ぼ", か: "が", さ: "ざ", け: "げ", こ: "ご", せ: "ぜ" };
    if (small && kind.includes("h")) {
      if (last === 1) { swap("いち", "いっ"); tail = voiced(P); }
      if (last === 6) { swap("ろく", "ろっ"); tail = voiced(P); }
      if (last === 8) { swap("はち", "はっ"); tail = voiced(P); }
      if (tens && !hundred) { swap("じゅう", "じゅっ"); tail = voiced(P); }
      if (hundred) { swap("ひゃく", "ひゃっ"); swap("びゃく", "びゃっ"); swap("ぴゃく", "ぴゃっ"); tail = v % 1000 ? voiced(P) : tail; }
      if (last === 3) tail = voiced(kind.includes("p") ? P : B);
      if (last === 4 && kind.includes("p")) tail = voiced(P);
    } else if (small && kind.includes("k")) {
      if (last === 1) swap("いち", "いっ");
      if (last === 6) swap("ろく", "ろっ");
      if (last === 8) swap("はち", "はっ");
      if (tens && !hundred) swap("じゅう", "じゅっ");
      if (hundred) { swap("ひゃく", "ひゃっ"); swap("びゃく", "びゃっ"); swap("ぴゃく", "ぴゃっ"); }
      if (last === 3 && kind.includes("g")) tail = voiced(B);
    } else if (small && kind.includes("s")) {
      if (last === 1) swap("いち", "いっ");
      if (last === 8) swap("はち", "はっ");
      if (tens && !hundred) swap("じゅう", "じゅっ");
      if (last === 3 && kind.includes("g")) tail = voiced(B);
    }
    if (kind.includes("4") && last === 4) swap("よん", "よ");
    if (kind.includes("i") && last === 4) swap("よん", "し");
    if (kind.includes("7") && last === 7) swap("なな", "しち");
    if (kind.includes("9") && last === 9) swap("きゅう", "く");
    return { num, tail };
  }
}

// ===== READING =====
class ReadingMaker {
  constructor(morph) {
    this.morph = morph;
    this.cache = new Map();
    this.books = new WeakMap();
  }
  static usual(text) {
    return text.replace(/[^\x00-\x7f]/g, (c) => USER_SETTINGS.yomi.variants[c] || c);
  }
  bookOf(doc) {
    if (this.books.has(doc.blocks)) return this.books.get(doc.blocks);
    const seen = new Map();
    for (const text of doc.blocks.flatMap((b) => BookDoc.texts(b))) {
      const marks = Markup.toChars(text);
      for (let i = 0; i < marks.length; i++) {
        if (!TextTool.isKanji(marks[i].c)) continue;
        let end = i;
        while (end < marks.length && TextTool.isKanji(marks[end].c)) end++;
        const part = marks.slice(i, end);
        i = end;
        if (part.length < USER_SETTINGS.yomi.bookWord || !part.every((c) => c.ruby && !c.ruby.silent)) continue;
        const reading = [...new Set(part.map((c) => c.ruby))].map((r) => r.text).join("");
        const word = part.map((c) => c.c).join("");
        (seen.get(word) || seen.set(word, new Set()).get(word)).add(TextTool.hiragana(reading));
      }
    }
    const book = new Map([...seen].filter(([, r]) => r.size === 1).map(([w, r]) => [w, [...r][0]]));
    this.books.set(doc.blocks, book);
    return book;
  }
  static allows(t, spans) {
    const own = spans.filter((s) => s.start < t.end && s.end > t.start);
    return !own.length || ReadingMaker.fitRuby(t, spans) || (own.every((s) => s.start >= t.start && s.end <= t.end) && [...t.s].every((c, i) => !TextTool.isKanji(c) || own.some((s) => t.start + i >= s.start && t.start + i < s.end)));
  }
  byWords(list, words, spans, sure) {
    if (!words) return list;
    const longest = Math.max(0, ...Object.keys(words).map((w) => w.length));
    const out = [];
    for (let i = 0; i < list.length; i++) {
      let hit = null;
      let s = list[i].s;
      for (let j = i + 1; j < list.length && s.length < longest; j++) {
        s += list[j].s;
        const t = { ...list[j], s, start: list[i].start, r: words[s], fit: undefined, sure };
        if (Object.hasOwn(words, s) && ReadingMaker.allows(t, spans)) hit = { j, t };
      }
      out.push(hit ? hit.t : list[i]);
      if (hit) i = hit.j;
    }
    return out;
  }
  static wordCuts(list, words, text) {
    const edges = new Set([0, ...list.map((t) => t.end)]);
    const cuts = [];
    for (const w of Object.keys(words || {})) {
      if (w.length < USER_SETTINGS.yomi.bookWord) continue;
      for (let a = text.indexOf(w); a >= 0; a = text.indexOf(w, a + w.length)) {
        const z = a + w.length;
        if ((edges.has(a) && edges.has(z)) || list.some((t) => t.start <= a && t.end >= z)) continue;
        cuts.push(a, z);
      }
    }
    return cuts;
  }
  static joinRuby(list, spans) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const s = spans.find((x) => x.start === list[i].start && x.end > list[i].end);
      const j = s ? list.findIndex((t) => t.end === s.end) : -1;
      if (j < 0) { out.push(list[i]); continue; }
      out.push({ ...list[j], s: list.slice(i, j + 1).map((t) => t.s).join(""), start: s.start, r: s.r, fit: s.r });
      i = j;
    }
    return out;
  }
  static fitRuby(t, spans) {
    const own = spans.filter((s) => s.start < t.end && s.end > t.start);
    if (!t.r || own.some((s) => s.start < t.start || s.end > t.end)) return false;
    let rule = "";
    for (let i = t.start; i < t.end; i++) {
      const s = own.find((x) => x.start === i);
      const c = t.s[i - t.start];
      rule += s ? TextTool.literal(s.r) : TextTool.isKanji(c) || /[0-9０-９]/.test(c) ? ".+" : TextTool.literal(TextTool.hiragana(c));
      if (s) i = s.end - 1;
    }
    return new RegExp(`^${rule}$`, "u").test(t.r);
  }
  joinVoiced(list) {
    const y = USER_SETTINGS.yomi;
    const out = [];
    for (const t of list) {
      const prev = out[out.length - 1];
      const voiced = Object.hasOwn(y.voiced, t.s) && y.voiced[t.s];
      if (!prev || !voiced || t.r !== voiced[0] || t.src === "ruby" || t.src === "user" || t.sup || prev.sup || !y.joinHead.test(prev.pos) || !y.joinTail.test(t.pos) || !/[\p{L}々]$/u.test(prev.s) || /^[ぁ-ゖ]$/.test(prev.s)) { out.push(t); continue; }
      const lead = /接尾/.test(prev.pos) && /^名詞/.test(out[out.length - 2]?.pos || "") && !/-(数|接尾-助数詞)$/.test(out[out.length - 2].pos) && !out[out.length - 2].sup ? out[out.length - 2] : null;
      if (lead) {
        out.pop();
        Object.assign(prev, { s: lead.s + prev.s, start: lead.start, r: (lead.r || TextTool.hiragana(lead.s)) + (prev.r || TextTool.hiragana(prev.s)), src: [lead.src, prev.src].find((x) => x === "ruby" || x === "user") });
      }
      const { src } = prev;
      out[out.length - 1] = { ...t, s: prev.s + t.s, start: prev.start, r: (prev.r || TextTool.hiragana(prev.s)) + voiced[1], sure: true, src: src === "doubt" ? undefined : src };
    }
    return out;
  }
  byBook(list, book, spans) {
    if (!book?.size) return list;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      let hit = null;
      let s = "";
      for (let j = i; j < list.length && TextTool.hasKanji(list[j].s); j++) {
        s += list[j].s;
        const r = book.get(s);
        if (r && !spans.some((p) => p.start < list[j].end && p.end > list[i].start)) hit = { j, t: { ...list[j], s, start: list[i].start, r, sure: true } };
      }
      if (!hit) { out.push(list[i]); continue; }
      out.push(hit.t);
      i = hit.j;
    }
    return out;
  }
  tokens(runs, words, book) {
    const text = runs.map((r) => r.t).join("");
    if (!text) return [];
    const spans = [];
    const cutsAt = [];
    let at = 0;
    for (const r of runs) {
      if (r.r) spans.push({ start: at, end: at + r.t.length, r: TextTool.hiragana(r.r), silent: r.silent });
      if (r.sup) cutsAt.push(at, at + r.t.length);
      at += r.t.length;
    }
    let list = this.analyze(text, null);
    const named = ReadingMaker.wordCuts(list, words, text);
    if (named.length) list = this.analyze(text, named);
    const crossed = list.filter((t) => spans.some((s) => (s.start > t.start && s.start < t.end) || (s.end > t.start && s.end < t.end)) && !ReadingMaker.fitRuby(t, spans));
    const partial = crossed.filter((t) => ![...t.s].every((c, i) => !TextTool.isKanji(c) || spans.some((s) => t.start + i >= s.start && t.start + i < s.end)) || spans.some((s) => s.start < t.end && s.end > t.end) || spans.some((s) => s.start < t.start && s.end > t.start));
    if (partial.length || cutsAt.length) list = this.analyze(text, [...named, ...cutsAt, ...spans.filter((s) => partial.some((t) => s.start < t.end && s.end > t.start)).flatMap((s) => [s.start, s.end])]);
    list = list.map((t) => ({ ...t }));
    for (const t of list) if (ReadingMaker.fitRuby(t, spans)) t.fit = t.r;
    const raised = [];
    for (let k = 0; k < cutsAt.length; k += 2) raised.push([cutsAt[k], cutsAt[k + 1]]);
    for (const t of list) t.sup = raised.some(([a, z]) => t.start >= a && t.end <= z);
    this.contextRules(list, text);
    list = ReadingMaker.joinRuby(this.byBook(this.byWords(list, this.morph.basicSet, spans, true), book, spans), spans);
    list = this.numbers(this.byWords(list, words, spans), spans);
    for (const t of list) {
      const own = spans.filter((s) => s.start < t.end && s.end > t.start);
      if (!own.length && !TextTool.hasKanji(t.s)) { t.r = t.whole || ""; continue; }
      if (own.length) {
        const r = ReadingMaker.fitRuby(t, spans) ? t.r : this.fromRuby(t, own);
        if (r || t.fit) { t.r = r || t.fit; t.src = own.some((s) => s.silent) ? "user" : "ruby"; continue; }
      }
      if (words && words[t.s]) { t.r = words[t.s]; t.src = "user"; continue; }
      if (!t.r) t.r = this.guess(t.s);
      if (!t.r) { t.r = ""; t.src = "none"; } else if (USER_SETTINGS.yomi.doubtful[t.s]) t.src = "doubt";
    }
    list = this.joinVoiced(list);
    for (const t of list) if (this.stands(t, text)) t.sure = true;
    this.phrases(list);
    return list;
  }
  stands(t, text) {
    return [...t.s].length === 1 && TextTool.isKanji(t.s) && !!t.r && !t.sup && !/-数/.test(t.pos) && !USER_SETTINGS.yomi.unforced.test(t.r) && !/[\p{N}]/u.test(text[t.start - 1] || "") && !TextTool.isKanji(text[t.start - 1]) && !TextTool.isKanji(text[t.end]);
  }
  analyze(text, cuts) {
    const key = cuts ? `${text}|${cuts}` : text;
    if (!this.cache.has(key)) {
      const usual = ReadingMaker.usual(text);
      if (this.cache.size > USER_SETTINGS.yomi.cacheMax) this.cache.clear();
      this.cache.set(key, this.morph.analyze(usual, cuts).map((t) => ({ ...t, s: text.slice(t.start, t.end) })));
    }
    return this.cache.get(key);
  }
  fromRuby(t, spans) {
    let out = "";
    let i = t.start;
    while (i < t.end) {
      const s = spans.find((x) => x.start === i && x.end <= t.end);
      if (s) { out += s.r; i = s.end; continue; }
      const ch = t.s[i - t.start];
      if (TextTool.isKanji(ch)) return null;
      out += TextTool.hiragana(ch);
      i++;
    }
    return out;
  }
  contextRules(list, text) {
    const y = USER_SETTINGS.yomi;
    list.forEach((t, i) => {
      const prev = list[i - 1];
      const next = list[i + 1];
      if (/^行(っ|き|く|け|こ|か)/.test(t.s) && t.s.length <= 3) {
        const object = prev?.s === "を" || (prev && /サ変接続/.test(prev.pos));
        if (/^行っ/.test(t.s)) t.r = (object ? "おこな" : "い") + t.s.slice(1);
      }
      const basic = this.morph.basic.get(ReadingMaker.usual(t.s));
      if (basic) Object.assign(t, { r: basic, sure: true });
      if (y.fixed[t.s]) t.r = y.fixed[t.s];
      for (const rule of y.near) {
        if (rule.s !== t.s) continue;
        const before = text.slice(0, t.start);
        const after = text.slice(t.end);
        if ((!rule.prev || rule.prev.test(prev?.pos || "")) && (!rule.before || rule.before.test(before)) && (!rule.after || rule.after.test(after))) { t.r = rule.r; break; }
      }
      if (t.s.startsWith("日本") && t.r.startsWith("にっぽん")) t.r = `にほん${t.r.slice(4)}`;
      if (t.s === "々" && prev) t.r = prev.r;
      if (t.s === "何" && next && /^[とでなのだ]/.test(next.s)) t.r = "なん";
    });
  }
  numbers(list, spans) {
    const y = USER_SETTINGS.yomi;
    const isNum = (t) => /^[〇一二三四五六七八九十百千万億兆]+$/.test(t.s) && (/数/.test(t.pos) || t.s.length === 1);
    const isDigit = (t) => !t.sup && /^[0-9０-９]+([,，][0-9０-９]{3})*$/.test(t.s);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!isNum(t) && !isDigit(t)) { out.push(t); continue; }
      let j = i;
      while (j + 1 < list.length && ((isNum(t) && isNum(list[j + 1])) || (isDigit(t) && (isDigit(list[j + 1]) || (/^[,，]$/.test(list[j + 1].s) && list[j + 2] && /^[0-9０-９]{3}$/.test(list[j + 2].s)))))) j++;
      const fits = (end, r) => ReadingMaker.allows({ s: list.slice(i, end + 1).map((x) => x.s).join(""), start: t.start, end: list[end].end, r }, spans);
      if (!fits(j, "")) j = i;
      const s = list.slice(i, j + 1).map((x) => x.s).join("");
      const kanji = isNum(t);
      const prevDigit = /[0-9０-９.．・]$/.test(out[out.length - 1]?.s || "");
      const v = prevDigit ? NaN : NumberReader.value(s);
      let used = 0;
      let counter = "";
      for (let k = Math.min(3, list.length - 1 - j); k > 0 && !used; k--) {
        const group = list.slice(j + 1, j + 1 + k);
        const c = group.map((x) => x.s).join("");
        if (k > 1 && spans.some((x) => x.start < group[k - 1].end && x.end > group[0].start) && !ReadingMaker.allows({ s: c, start: group[0].start, end: group[k - 1].end, r: "" }, spans)) continue;
        const known = Object.keys(y.counters).filter((x) => c === x || (k === 1 && c.startsWith(x) && y.counterTail.test(c.slice(x.length)))).sort((a, b) => b.length - a.length)[0];
        if (known || y.special[c]) { used = k; counter = known || c; if (counter !== c) used = 1; }
      }
      if (v === 1 && counter === "日" && fits(j + used, "ついたち") && /月$/.test(out[out.length - 1]?.s || "")) {
        out.push({ ...t, s: s + counter, end: list[j + used].end, r: "ついたち", pos: "名詞-副詞可能" });
        i = j + used;
        continue;
      }
      const first = { ...t, fit: undefined, s, start: t.start, end: list[j].end, pos: "名詞-数" };
      const read = used && Number.isFinite(v) ? NumberReader.withCounter(v, counter) : null;
      if (read && (!read.whole || fits(j + used, read.whole))) {
        const group = list.slice(j + 1, j + 1 + used);
        const c = { ...group[0], fit: undefined, s: group.map((x) => x.s).join(""), end: group[group.length - 1].end, pos: "名詞-接尾-助数詞" };
        const extra = c.s.slice(counter.length);
        const extraRead = extra ? y.tailRead[extra] || extra : "";
        if (read.whole) out.push({ ...first, s: s + c.s, end: c.end, r: read.whole + extraRead, whole: read.whole + extraRead });
        else if (kanji) out.push({ ...first, r: read.num }, { ...c, r: read.tail + extraRead });
        else out.push({ ...first, r: "" }, { ...c, r: read.tail + extraRead });
        i = j + used;
        continue;
      }
      if (kanji) out.push({ ...first, r: s.length === 1 && t.r && !/数/.test(t.pos) ? t.r : Number.isFinite(v) ? NumberReader.read(v) : t.r });
      else out.push({ ...first, r: "" });
      i = j;
    }
    return out;
  }
  guess(word) {
    const s = ReadingMaker.usual(word);
    if (s.length < 2) return "";
    let out = "";
    for (const c of s) {
      if (!TextTool.isKanji(c)) { out += TextTool.hiragana(c); continue; }
      const one = this.morph.words.get(c);
      if (one === undefined) return "";
      out += this.morph.readingAt((one - (one % 256)) / 256);
    }
    return out;
  }
  phrases(list) {
    const y = USER_SETTINGS.yomi;
    list.forEach((t, i) => {
      const prev = list[i - 1];
      if (!prev) return;
      const symbol = /^[^\p{L}\p{N}]+$/u;
      if (symbol.test(t.s) && !/^[「『（(〈《【［“]/.test(t.s)) return;
      if (/[「『（(〈《【［“・〜～\-－/／]$/.test(prev.s) || /[\s　、。，．]$/.test(prev.s)) return;
      if (/^(助詞|助動詞)/.test(t.pos) || /接尾|非自立/.test(t.pos) || /^接頭詞/.test(prev.pos)) return;
      if (/^名詞/.test(t.pos) && /^名詞/.test(prev.pos) && !/副詞可能/.test(prev.pos)) return;
      if (/^動詞/.test(t.pos) && y.suru.test(t.s) && /サ変接続/.test(prev.pos)) return;
      if (/^名詞-数/.test(prev.pos) && !/^名詞/.test(t.pos)) return;
      t.g = 1;
    });
  }
}
