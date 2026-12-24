import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import vm from "node:vm";
const S = fileURLToPath(new URL("../src/", import.meta.url));
globalThis.document = { getElementById: (id) => ({ textContent: fs.readFileSync(new URL("../vendor/dict.b64", import.meta.url), "utf8") }) };
const src = fs.readdirSync(S).filter((f) => /^(00|05|10|20|50)_.*\.js$/.test(f)).sort().map((f) => fs.readFileSync(S + f, "utf8")).join("\n");
const { MorphAnalyzer, ReadingMaker, Markup } = vm.runInThisContext(src + ";({MorphAnalyzer,ReadingMaker,Markup})");
const m = new MorphAnalyzer(); await m.load();
const r = new ReadingMaker(m);
const read = (t, words) => r.tokens(Markup.parse(t), words).map((x) => x.r || x.s).join("");
const cases = [
  ["三人の人が行った", "さんにんのひとがいった"], ["会議を行った", "かいぎをおこなった"], ["一本の木", "いっぽんのき"],
  ["一人で上手に市場へ行った", "ひとりでじょうずにいちばへいった"], ["1人ずつ", "ひとりずつ"], ["国を守る", "くにをまもる"], ["行う", "おこなう"], ["読む", "よむ"], ["美しい", "うつくしい"],
  ["1945年8月15日", "1945ねん8がつ15にち"], ["二十世紀", "にじゅっせいき"], ["日本国憲法", "にほんこくけんぽう"], ["三分の二以上", "さんぶんのにいじょう"], ["3分の2以上", "3ぶんの2いじょう"],
  ["第一次世界大戦", "だいいちじせかいたいせん"], ["四月一日", "しがつついたち"], ["10分間", "10ぷんかん"], ["二つの議院", "ふたつのぎいん"], ["｜織田信長《おだのぶなが》", "おだのぶなが"], ["｜条《じょう》｜約《やく》を結ぶ", "じょうやくをむすぶ"],
  ["私たちの国", "わたしたちのくに"], ["有権者の50分の1以上", "ゆうけんしゃの50ぶんの1いじょう"], ["一票の格差", "いっぴょうのかくさ"], ["参議院は二院制", "さんぎいんはにいんせい"], ["10日以内に解散", "とおかいないにかいさん"], ["一方で", "いっぽうで"], ["一定の年齢", "いっていのねんれい"], ["十分な睡眠", "じゅうぶんなすいみん"], ["使い方", "つかいかた"], ["国会の中で", "こっかいのなかで"], ["18歳以上", "18さいいじょう"], ["55年体制", "55ねんたいせい"], ["主権者", "しゅけんしゃ"], ["その後も", "そのごも"], ["主な国々", "おもなくにぐに"], ["違憲状態", "いけんじょうたい"], ["二院制と衆議院の優越", "にいんせいとしゅうぎいんのゆうえつ"], ["1つの", "ひとつの"], ["百二十三", "ひゃくにじゅうさん"], ["市町村長", "しちょうそんちょう"],["三権分立","さんけんぶんりつ"],["二〇二四年","にせんにじゅうよねん"],["数千人","すうせんにん"],["世界遺産は年々増えている","せかいいさんはねんねんふえている"]
];
let ok = 0;
for (const [a, b] of cases) { const x = read(a); if (x === b) ok++; else console.log("NG", a, x, "期待:", b, r.tokens(Markup.parse(a)).map((t) => t.s + "/" + t.pos).join(" ")); }
console.log(`${ok}/${cases.length}`);
if (process.argv[2]) {
  const lines = fs.readFileSync(process.argv[2], "utf8").split("\n");
  for (const l of lines) { const t = l.replace(/^\d+ p\S+ \S+ (\[\S+\] )?(ref=\S+ )?/, "").split(/ (CAP|ROWS|INNER):/)[0]; const k = r.tokens(Markup.parse(t)); console.log(k.map((x) => (x.g ? "|" : "") + (x.src === "none" ? "??" : "") + (x.r || x.s)).join("")); }
}
