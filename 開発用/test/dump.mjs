import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import fs from "node:fs";
const [pdf, outDir, from = 1, to = 999] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const V = fileURLToPath(new URL("../vendor/", import.meta.url)), S = fileURLToPath(new URL("../src/", import.meta.url));
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage();
p.on("pageerror", (e) => console.log("ERR", e.message));
p.on("console", (m) => m.type() === "error" && console.log("LOG", m.text()));
const src = fs.readdirSync(S).filter((f) => /^[0-4]\d_.*\.js$/.test(f)).sort().map((f) => fs.readFileSync(S + f, "utf8")).join("\n");
await p.setContent(`<body><script type="text/plain" id="pdfjs-worker-src">${fs.readFileSync(V + "pdf.worker.txt", "utf8")}</script><script type="application/json" id="pdfjs-cmaps">${fs.readFileSync(V + "cmaps.json", "utf8")}</script></body>`);
await p.addScriptTag({ content: fs.readFileSync(V + "pdf.js", "utf8") });
await p.addScriptTag({ content: src + "\nwindow.T={PdfReader,BookAnalyzer};" });
const data = fs.readFileSync(pdf).toString("base64");
const res = await p.evaluate(async ([data, from, to]) => {
  const r = new T.PdfReader();
  const n = await r.open(T.PdfReader.base64ToBytes(data).buffer);
  const t0 = performance.now();
  const pages = await r.readPages(from, Math.min(to, n));
  const t1 = performance.now();
  const a = new T.BookAnalyzer(pages);
  const { blocks, labels } = a.run();
  const t2 = performance.now();
  const imgs = [];
  const color = { para: "#06c", heading: "#c00", note: "#080", figure: "#c0c", table: "#a60" };
  for (const [i, pg] of pages.entries()) {
    const c = document.createElement("canvas");
    await r.renderTo(c, pg.n, 1.5);
    const g = c.getContext("2d");
    g.lineWidth = 2; g.font = "bold 15px sans-serif";
    blocks.forEach((b, k) => b.regions.filter((q) => q.p === i).forEach((q) => {
      g.strokeStyle = g.fillStyle = b.hidden ? "#999" : color[b.type];
      if (b.box) g.setLineDash([6, 3]); else g.setLineDash([]);
      g.strokeRect(q.x * c.width, q.y * c.height, q.w * c.width, q.h * c.height);
      g.fillText(k + (b.type === "heading" ? "H" + b.level : ""), q.x * c.width - 4, q.y * c.height - 2);
    }));
    imgs.push(c.toDataURL("image/jpeg", 0.8));
  }
  return { n, blocks, labels, imgs, body: a.body, ms: [t1 - t0, t2 - t1], stats: pages.map((x) => ({ ...x.stats, shapes: x.shapes.length })) };
}, [data, +from, +to]);
res.imgs.forEach((d, i) => fs.writeFileSync(`${outDir}/p${String(+from + i).padStart(3, "0")}.jpg`, Buffer.from(d.split(",")[1], "base64")));
fs.writeFileSync(`${outDir}/blocks.txt`, res.blocks.map((b, i) => `${i} p${b.regions.map((r) => r.p + 1).join("+")} ${b.type}${b.level || ""}${b.hidden ? "(hidden)" : ""}${b.box ? " [" + b.box + "]" : ""}${b.ref ? " ref=" + b.ref : ""} ${b.text ?? ""}${b.caption ? " CAP:" + b.caption : ""}${b.rows ? " ROWS:" + b.rows.map((r) => r.map((c) => c.t).join(" | ")).join(" // ") : ""}${b.inner ? " INNER:" + b.inner : ""}`).join("\n"));
console.log(res.n, res.labels.join(","), JSON.stringify(res.body), res.ms.map(Math.round), res.blocks.length);
await b.close();
