import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const parts = {
  "app.css": () => read("src/app.css").trim(),
  "viewer-bar.html": () => read("src/viewer-bar.html").trim(),
  "viewer.css": () => read("src/viewer.css").trim(),
  "viewer.js": () => read("src/viewer.js").trim(),
  license: () => read("vendor/LICENSE-ipadic.txt").trim(),
  dict: () => read("vendor/dict.b64").trim(),
  worker: () => read("vendor/pdf.worker.txt"),
  cmaps: () => read("vendor/cmaps.json"),
  pdfjs: () => read("vendor/pdf.js"),
  "app.js": () => fs.readdirSync(path.join(root, "src")).filter((f) => /^\d\d_.*\.js$/.test(f)).sort().map((f) => read(`src/${f}`).trimEnd()).join("\n\n")
};
const html = read("src/index.tpl.html").replace(/\{\{([\w.-]+)\}\}/g, (_, k) => parts[k]());
const out = process.argv[2] || path.join(root, "dist/index.html");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(out, (html.length / 1e6).toFixed(1), "MB");
