import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const [dir, out] = process.argv.slice(2);
const hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const hasKanji = (s) => /[一-鿿㐀-䶿豈-﫿々〆ヶ〇]/.test(s);
const words = new Map();

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".csv")).sort()) {
  for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
    if (!line || line.startsWith('"')) continue;
    const c = line.split(",");
    const id = Number(c[1]);
    const cost = Number(c[3]);
    const word = c[0].normalize("NFKC");
    if (/[0-9\s]/.test(word) || (/[A-Za-z]/.test(word) && !hasKanji(word))) continue;
    const reading = hasKanji(word) ? hira(c[11] && c[11] !== "*" ? c[11] : "") : "";
    if (!words.has(word)) words.set(word, new Map());
    const byId = words.get(word);
    if (!byId.has(id) || byId.get(id).cost > cost) byId.set(id, { id, cost, reading });
  }
}

const FALLBACK = { id: 1285, cost: 13000 };
const single = new Map();
for (const [w, ids] of words) if ([...w].length === 1 && hasKanji(w)) single.set(w, new Set([...ids.values()].map((e) => e.reading).filter(Boolean)));
const loose = (r) => { const o = new Set([r]); o.add(r.replace(/^[がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ]/, (c) => String.fromCharCode(c.charCodeAt(0) - (/[ぱぴぷぺぽ]/.test(c) ? 2 : 1)))); if (/っ$/.test(r)) for (const x of "くつちき") o.add(r.slice(0, -1) + x); return o; };
const votes = new Map();
for (const [w, ids] of words) {
  const cs = [...w];
  if (cs.length !== 2 || !cs.every(hasKanji) || cs[0] === cs[1]) continue;
  for (const { reading } of ids.values()) for (const [target, known, head] of [[cs[0], cs[1], true], [cs[1], cs[0], false]]) {
    if (single.has(target)) continue;
    for (let n = 1; n < reading.length; n++) {
      const [mine, other] = head ? [reading.slice(0, n), reading.slice(n)] : [reading.slice(n), reading.slice(0, n)];
      if (mine.length > 4) continue;
      const hit = [...loose(other)].some((x) => single.get(known)?.has(x));
      const v = votes.get(target) || votes.set(target, new Map()).get(target);
      for (const m of loose(mine)) v.set(m, (v.get(m) || 0) + (hit ? 5 : 1 / reading.length));
    }
  }
}
for (const [c, v] of votes) {
  const best = [...v].filter(([r]) => !/^[んーゃゅょっ]|っ$/.test(r)).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0];
  if (best) words.set(c, new Map([[FALLBACK.id, { ...FALLBACK, reading: best[0] }]]));
}
console.log("fallback", votes.size, [..."抄圏閥墾繭箋賜謄"].map((c) => c + (words.get(c) ? [...words.get(c).values()].map((e) => e.reading).join("/") : "-")).join(" "));

const [size] = fs.readFileSync(path.join(dir, "matrix.def"), "utf8").split("\n", 1)[0].split(" ").map(Number);
const matrix = new Int16Array(size * size);
fs.readFileSync(path.join(dir, "matrix.def"), "utf8").split("\n").slice(1).forEach((l) => {
  if (!l) return;
  const [a, b, v] = l.split(" ").map(Number);
  matrix[a * size + b] = v;
});

const pos = [];
const lidpos = [];
fs.readFileSync(path.join(dir, "left-id.def"), "utf8").split("\n").forEach((l) => {
  if (!l) return;
  const sp = l.indexOf(" ");
  const name = l.slice(sp + 1).split(",").slice(0, 4).filter((x) => x !== "*").join("-");
  let i = pos.indexOf(name);
  if (i < 0) i = pos.push(name) - 1;
  lidpos[Number(l.slice(0, sp))] = i;
});

const unk = fs.readFileSync(path.join(dir, "unk.def"), "utf8").split("\n").filter(Boolean).map((l) => l.split(",")).map((c) => [c[0], Number(c[1]), Number(c[3])]);
const keys = [...words.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const lines = [];
const counts = [];
const ids = [];
const costs = [];
const readings = [];
let prev = "";
for (const w of keys) {
  let n = 0;
  while (n < prev.length && n < w.length && n < 70 && prev[n] === w[n]) n++;
  lines.push(String.fromCharCode(48 + n) + w.slice(n));
  prev = w;
  const list = [...words.get(w).values()];
  counts.push(list.length);
  let last = null;
  for (const e of list) {
    ids.push(e.id);
    costs.push(e.cost);
    readings.push(e.reading === last ? "=" : e.reading);
    last = e.reading;
  }
}
const split16 = (arr) => {
  const b = Buffer.alloc(arr.length * 2);
  arr.forEach((v, i) => { b[i] = v & 255; b[arr.length + i] = (v >> 8) & 255; });
  return b;
};
const parts = [Buffer.from(lines.join("\n")), Buffer.from(counts), split16(ids), split16(costs), split16([...matrix]), Buffer.from(readings.join("\n"))];
const head = Buffer.from(JSON.stringify({ n: size, sizes: parts.map((p) => p.length), pos, lidpos, unk }));
const hs = Buffer.alloc(4);
hs.writeUInt32LE(head.length);
const packed = zlib.deflateSync(Buffer.concat([hs, head, ...parts]), { level: 9, memLevel: 9 });
fs.writeFileSync(out, packed.toString("base64"));
console.log(keys.length, "words", ids.length, "entries", (packed.length / 1e6).toFixed(2), "MB");
