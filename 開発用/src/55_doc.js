// ===== DOCUMENT DATA =====
class BookDoc {
  static TYPES = ["heading", "para", "note", "figure", "table"];
  static create({ blocks, labels, source, title }) {
    let seq = 0;
    const now = new Date().toISOString();
    return {
      format: USER_SETTINGS.format,
      version: USER_SETTINGS.formatVersion,
      title,
      created: now,
      source,
      labels,
      words: {},
      seq: blocks.length,
      blocks: blocks.map((b) => {
        const out = { id: `k${++seq}`, type: b.type, page: b.regions[0].p, regions: b.regions };
        for (const k of ["level", "text", "ref", "box", "hidden", "role", "caption", "alt", "inner", "rows"]) if (b[k] !== undefined && b[k] !== "" && b[k] !== false) out[k] = b[k];
        return out;
      })
    };
  }
  static normalize(raw) {
    const t = USER_SETTINGS.text;
    if (!raw || raw.format !== USER_SETTINGS.format || !Array.isArray(raw.blocks)) throw new Error(t.errNotOurs);
    if (raw.version > USER_SETTINGS.formatVersion) throw new Error(t.errNewer);
    const str = (v) => (typeof v === "string" ? v : "");
    const num = (v) => (Number.isFinite(v) ? v : 0);
    const ids = new Set();
    let seq = num(raw.seq);
    const blocks = raw.blocks.filter((b) => b && BookDoc.TYPES.includes(b.type)).map((b) => {
      let id = /^[\w-]+$/.test(b.id) ? b.id : `k${++seq}`;
      while (ids.has(id)) id = `k${++seq}`;
      ids.add(id);
      const out = { id, type: b.type, page: num(b.page), regions: (Array.isArray(b.regions) ? b.regions : []).map((r) => ({ p: num(r.p), x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) })) };
      if (b.type === "heading") out.level = Math.min(3, Math.max(1, num(b.level) || 3));
      for (const k of ["text", "ref", "role", "caption", "alt", "inner"]) if (str(b[k])) out[k] = b[k];
      if (/^[\w-]+$/.test(str(b.box))) out.box = b.box;
      if (/^[\w-]+$/.test(str(b.asset))) out.asset = b.asset;
      if (b.hidden) out.hidden = true;
      if (b.type === "table") out.rows = (Array.isArray(b.rows) ? b.rows : []).map((r) => (Array.isArray(r) ? r : []).map((c) => ({ t: str(c.t), cs: num(c.cs) || 1, rs: num(c.rs) || 1, h: !!c.h })));
      return out;
    });
    const words = {};
    for (const [k, v] of Object.entries(raw.words || {})) if (typeof v === "string") words[k] = v;
    const s = raw.source || {};
    return {
      format: raw.format, version: USER_SETTINGS.formatVersion, title: str(raw.title), created: str(raw.created),
      source: { name: str(s.name), fingerprint: str(s.fingerprint), from: num(s.from) || 1, count: num(s.count) },
      labels: (Array.isArray(raw.labels) ? raw.labels : []).map(str), words, seq, blocks
    };
  }
  static texts(b) {
    if (b.type === "table") return [b.caption, ...b.rows.flat().map((c) => c.t)].filter(Boolean);
    if (b.type === "figure") return [b.caption, b.alt].filter(Boolean);
    return [b.text].filter(Boolean);
  }
  static pageCount(doc) {
    return Math.max(doc.source.count || 0, ...doc.blocks.map((b) => b.page + 1), 1);
  }
  static pageLabel(doc, p) {
    return doc.labels[p] || "";
  }
}

// ===== OUTPUT HTML =====
class HtmlExporter {
  constructor(maker) {
    this.maker = maker;
  }
  static css() {
    return UI.byId("viewer-css").textContent;
  }
  static js() {
    return UI.byId("viewer-js").textContent;
  }
  inline(text, doc, refs) {
    const esc = TextTool.escape;
    const runs = Markup.parse(text || "");
    const tokens = this.maker.tokens(runs, doc.words, this.maker.bookOf(doc));
    const chars = [];
    for (const r of runs) for (const c of r.t.split("")) chars.push({ c, r });
    const segs = (from, to) => {
      const out = [];
      for (let i = from; i < to; i++) {
        const last = out[out.length - 1];
        if (last && last.r === chars[i].r) last.t += chars[i].c; else out.push({ r: chars[i].r, t: chars[i].c });
      }
      return out;
    };
    const paint = ({ r, t }, skipBold) => {
      let h = esc(t);
      if (r.r && !r.silent && t === r.t) h = `<ruby>${h}<rp>（</rp><rt>${esc(r.r)}</rt><rp>）</rp></ruby>`;
      if (r.sup) h = /[A-Za-z]$/.test(runs[runs.indexOf(r) - 1]?.t || "") ? `<sup>${h}</sup>` : `<sup class="mk">${h}</sup>`;
      return r.b && !skipBold ? `<b>${h}</b>` : h;
    };
    const joinTokens = [];
    for (const t of tokens) {
      const last = joinTokens[joinTokens.length - 1];
      const run = chars[t.start].r;
      if (last && run.r && !run.silent && last.runs.includes(run)) { last.end = t.end; last.r += t.r || t.s; last.runs.push(chars[t.end - 1].r); }
      else joinTokens.push({ ...t, runs: [run, chars[t.end - 1].r] });
    }
    let html = "";
    let open = false;
    let closing = false;
    for (const t of joinTokens) {
      const s = chars.slice(t.start, t.end).map((x) => x.c).join("");
      if (closing && !/^[」』）)〉》】］”。！？!?]+$/.test(s)) { html += "</span>"; open = closing = false; }
      if (!open) { html += '<span class="s">'; open = true; }
      if (t.g) html += '<i class="g"></i>';
      const parts = segs(t.start, t.end);
      const bold = parts.every((x) => x.r.b);
      const body = parts.map((x) => paint(x, bold)).join("");
      let h = body;
      const ref = (!/^[0-9]/.test(s) && !refs?.raised?.has(s)) || parts.every((x) => x.r.sup) ? refs?.get(s) : null;
      if (ref) h = `<a class="ref" id="r-${ref}" href="#${ref}">${body}</a>`;
      else if (t.r && t.r !== s) h = `<span class="w" data-y="${esc(t.r)}"${t.src === "ruby" || t.src === "user" ? ' data-f="1"' : ""}>${body}</span>`;
      else if (/^[、。，．]+$/.test(s)) h = `<span class="p">${body}</span>`;
      html += bold ? `<b>${h}</b>` : h;
      if (/[。！？!?]$/.test(s)) closing = true;
    }
    return open ? `${html}</span>` : html;
  }
  block(b, doc, assets, refs) {
    const esc = TextTool.escape;
    const t = (x) => this.inline(x, doc, b.type === "para" ? refs.get(b.regions[0]?.p ?? b.page) : null);
    if (b.type === "heading") return `<h${b.level + 1} id="${b.id}">${t(b.text)}</h${b.level + 1}>`;
    if (b.type === "para") return `<p id="${b.id}">${t(b.text)}</p>`;
    if (b.type === "note") {
      const back = b.ref && refs.linked?.has(b.id) ? `<a class="back" href="#r-${b.id}">${this.inline(USER_SETTINGS.text.outBack, doc).replace('<span class="s">', "<span>")}</a>` : "";
      const [, lead, rest] = USER_SETTINGS.termLead.exec(b.text) || [];
      const head = USER_SETTINGS.termTitle.test(Markup.plain(b.text).trim()) ? " head" : "";
      const text = lead ? `<p class="lead">${t(lead)}</p><p>${t(rest)}${back}</p>` : `<p>${t(b.text)}${back}</p>`;
      return `<aside class="note${head}" id="${b.id}">${text}</aside>`;
    }
    const caption = b.caption ? `<figcaption>${t(b.caption)}</figcaption>` : "";
    if (b.type === "table") {
      const rows = b.rows.map((r) => `<tr>${r.map((c) => {
        const tag = c.h ? "th" : "td";
        return `<${tag}${c.cs > 1 ? ` colspan="${c.cs}"` : ""}${c.rs > 1 ? ` rowspan="${c.rs}"` : ""}>${t(c.t)}</${tag}>`;
      }).join("")}</tr>`).join("");
      return `<figure class="table" id="${b.id}">${caption}<div class="scroll" tabindex="0"><table>${rows}</table></div></figure>`;
    }
    const a = assets.get(b.asset);
    const img = a ? `<img data-asset="${esc(b.asset)}" src="${esc(a.url)}" width="${a.w}" height="${a.h}" style="max-width:min(100%,${Math.round(a.show)}px)" data-show="${Math.round(a.show)}" alt="${esc(Markup.plain(b.alt || ""))}">` : "";
    return `<figure id="${b.id}">${img}${b.alt ? `<p class="alt">${t(b.alt)}</p>` : ""}${caption}</figure>`;
  }
  static linkNotes(blocks) {
    const refs = new Map();
    refs.linked = new Set();
    refs.raised = new Set(blocks.filter((b) => b.type === "para" && !b.hidden).flatMap((b) => [...b.text.matchAll(/\^([^^\n]{1,6})\^/g)].map((m) => m[1])));
    for (const n of blocks) {
      if (n.type !== "note" || !n.ref || n.hidden || !Markup.plain(n.text).startsWith(n.ref)) continue;
      const own = n.regions[0]?.p ?? n.page;
      const plainMark = /^[0-9]/.test(n.ref);
      for (const p of plainMark ? [own] : [own, own - 1]) {
        const map = refs.get(p) || refs.set(p, new Map()).get(p);
        if (map.has(n.ref)) break;
        const used = blocks.some((b) => b.type === "para" && !b.hidden && (b.regions[0]?.p ?? b.page) === p && (plainMark ? b.text.includes(`^${n.ref}^`) : Markup.plain(b.text).includes(n.ref)));
        if (used) { map.raised = refs.raised; map.set(n.ref, n.id); refs.linked.add(n.id); break; }
      }
    }
    return refs;
  }
  body(doc, assets) {
    const t = USER_SETTINGS.text;
    const list = doc.blocks.filter((b) => !b.hidden);
    const refs = HtmlExporter.linkNotes(list);
    let html = "";
    let box = "";
    let page = -1;
    for (const b of list) {
      if (box && b.box !== box) { html += "</section>"; box = ""; }
      if (b.page !== page && !box) {
        page = b.page;
        const label = BookDoc.pageLabel(doc, page);
        if (label) html += `<div class="pg" id="pg-${page + 1}">${this.inline(t.outPage(label), doc)}</div>`;
      }
      if (b.box && !box) { html += '<section class="box">'; box = b.box; }
      html += this.block(b, doc, assets, refs) + "\n";
    }
    return box ? `${html}</section>` : html;
  }
  hiddenAssets(doc, assets) {
    const esc = TextTool.escape;
    const imgs = doc.blocks.filter((b) => b.hidden && assets.has(b.asset)).map((b) => { const a = assets.get(b.asset); return `<img data-asset="${esc(b.asset)}" src="${esc(a.url)}" width="${a.w}" height="${a.h}" data-show="${Math.round(a.show)}">`; });
    return imgs.length ? `<template id="reflow-hidden">${imgs.join("")}</template>\n` : "";
  }
  build(doc, assets) {
    const esc = TextTool.escape;
    const t = USER_SETTINGS.text;
    const data = JSON.stringify({ ...doc, saved: new Date().toISOString() }).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");
    const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'";
    return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.title)}</title>
<style>${HtmlExporter.css()}</style>
</head>
<body>
${UI.byId("viewer-bar").innerHTML.trim()}
<main id="book">
<h1 class="title">${this.inline(doc.title, doc)}</h1>
${this.body(doc, assets)}</main>
<noscript><p class="nojs">${esc(t.outNoScript)}</p></noscript>
${this.hiddenAssets(doc, assets)}<script type="application/json" id="reflow-data">${data}<\/script>
<script>${HtmlExporter.js()}<\/script>
</body>
</html>`;
  }
  static split(doc, level) {
    const parts = [];
    let cur = null;
    for (const b of doc.blocks) {
      if (!cur || (b.type === "heading" && !b.hidden && b.level <= level && cur.blocks.some((x) => !x.hidden))) {
        const lead = [];
        if (cur) while (cur.blocks.length && cur.blocks[cur.blocks.length - 1].page === b.page && cur.blocks[cur.blocks.length - 1].hidden) lead.unshift(cur.blocks.pop());
        parts.push((cur = { title: b.type === "heading" ? Markup.plain(b.text) : "", blocks: lead }));
      }
      cur.blocks.push(b);
    }
    return parts.map((p) => ({ ...doc, title: p.title && parts.length > 1 ? `${doc.title}　${p.title}` : doc.title, part: p.title, blocks: p.blocks }));
  }
}

class HtmlImporter {
  static parse(html) {
    const dom = new DOMParser().parseFromString(html, "text/html");
    const node = dom.getElementById("reflow-data");
    if (!node) throw new Error(USER_SETTINGS.text.errNotOurs);
    const doc = BookDoc.normalize(JSON.parse(node.textContent));
    const assets = new Map();
    const stored = dom.getElementById("reflow-hidden")?.content.querySelectorAll("img[data-asset]") || [];
    for (const img of [...dom.querySelectorAll("img[data-asset]"), ...stored]) {
      const url = img.getAttribute("src") || "";
      if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) assets.set(img.dataset.asset, { url, w: Number(img.getAttribute("width")) || 0, h: Number(img.getAttribute("height")) || 0, show: Number(img.dataset.show) || 0 });
    }
    return { doc, assets };
  }
}
