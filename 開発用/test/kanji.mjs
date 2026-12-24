import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs"; import vm from "node:vm";
const S = fileURLToPath(new URL("../src/", import.meta.url));
globalThis.document = { getElementById: () => ({ textContent: fs.readFileSync(new URL("../vendor/dict.b64", import.meta.url), "utf8") }) };
const { MorphAnalyzer } = vm.runInThisContext(fs.readdirSync(S).filter((f) => /^(00|05|10|20|50)_/.test(f)).sort().map((f) => fs.readFileSync(S + f, "utf8")).join("\n") + ";({MorphAnalyzer})");
const m = new MorphAnalyzer(); await m.load();
const dec = new TextDecoder("euc-jp"); const miss = [[], []];
for (let a = 0xb0; a <= 0xf4; a++) for (let b = 0xa1; b <= 0xfe; b++) { const c = dec.decode(new Uint8Array([a, b])); if (c.length === 1 && c !== "\ufffd" && !m.words.has(c)) miss[a < 0xd0 ? 0 : 1].push(c); }
console.log("第1水準で単独の読みなし", miss[0].length, miss[0].join("")); console.log("第2水準", miss[1].length);
