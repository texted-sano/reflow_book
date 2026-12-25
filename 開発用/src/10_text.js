// ===== TEXT =====
const UI = {
  docs: new Set([document]),
  byId(id) {
    for (const d of UI.docs) { const n = d.getElementById(id); if (n) return n; }
    return null;
  },
  el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
};

class TextTool {
  static fixGlyphs(s) {
    return String(s ?? "")
      .replace(/[⼀-⿕]/g, (ch) => ch.normalize("NFKC"))
      .replace(/[⺀-⻿]/g, (ch) => USER_SETTINGS.radicalMap[ch] || ch)
      .replace(/[戶黑黃靑]/g, (ch) => USER_SETTINGS.oldFormMap[ch])
      .replace(/[­​-‍﻿]/g, "")
      .replace(/[\u0000-\u001f\u00a0\u2002-\u200a]/g, " ");
  }
  static isKanji(ch) {
    return /[一-鿿㐀-䶿豈-﫿々〆ヶ〇𠀀-𪛟]/u.test(ch || "");
  }
  static hasKanji(s) {
    return /[一-鿿㐀-䶿豈-﫿々〆〇𠀀-𪛟]/u.test(s);
  }
  static hasJapanese(s) {
    return /[ぁ-ゟァ-ヺ一-鿿]/u.test(s);
  }
  static isKatakana(s) {
    return /^[ァ-ヶー・]+$/.test(s.trim());
  }
  static isKana(s) {
    return /^[ぁ-ゟァ-ヺー・]+$/u.test(s);
  }
  static hiragana(s) {
    return String(s).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }
  static charWidth(ch) {
    return /[\x20-\x7e｡-ﾟ]/.test(ch) ? 0.5 : 1;
  }
  static join(a, b) {
    return /[A-Za-z0-9,.;:)]$/.test(a) && /^[A-Za-z0-9(]/.test(b) ? `${a} ${b}` : a + b;
  }
  static tightenSpacing(s) {
    const t = s.trim();
    return /^(?:[^\s\x21-\x7e][\s　]+){2,}[^\s\x21-\x7e]$/u.test(t) ? t.replace(/[\s　]+/g, "") : t;
  }
  static escape(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  static shorten(s, n) {
    return s.length > n ? `${s.slice(0, n)}…` : s;
  }
}

class Markup {
  static PATTERN = /｜([^《｜\n]+)《(=?)([^》\n]*)》|\*\*([^*]+)\*\*|\^([^^\n]{1,20})\^/g;
  static parse(text, bold = false) {
    const runs = [];
    let at = 0;
    const plain = (t) => { if (t) runs.push({ t, b: bold }); };
    for (const m of text.matchAll(Markup.PATTERN)) {
      plain(text.slice(at, m.index));
      if (m[1] !== undefined) runs.push({ t: m[1], r: m[3], silent: !!m[2], b: bold });
      else if (m[4] !== undefined) runs.push(...Markup.parse(m[4], true));
      else runs.push({ t: m[5], sup: true, b: bold });
      at = m.index + m[0].length;
    }
    plain(text.slice(at));
    return runs;
  }
  static plain(text) {
    return Markup.parse(text || "").map((r) => r.t).join("");
  }
  static toChars(text) {
    return Markup.parse(text || "").flatMap((r) => {
      const ruby = r.r === undefined ? undefined : { text: r.r, silent: r.silent };
      return [...r.t].map((c) => ({ c, b: r.b, sup: !!r.sup, ruby }));
    });
  }
  static fromChars(chars) {
    let out = "";
    let bold = false;
    let i = 0;
    while (i < chars.length) {
      const c = chars[i];
      const wantBold = !!c.b && !c.sup;
      if (wantBold !== bold) { out += "**"; bold = wantBold; }
      if (c.sup) {
        let s = "";
        while (i < chars.length && chars[i].sup) s += chars[i++].c;
        out += /^\s*$/.test(s) ? s : `^${s.trim()}^`;
      } else if (c.ruby) {
        let s = "";
        const ruby = c.ruby;
        while (i < chars.length && chars[i].ruby === ruby) s += chars[i++].c;
        out += `｜${s}《${ruby.silent ? "=" : ""}${ruby.text}》`;
      } else {
        out += c.c;
        i++;
      }
    }
    return bold ? `${out}**` : out;
  }
  static setReading(text, start, end, reading) {
    const chars = Markup.toChars(text);
    const units = [];
    let at = 0;
    for (const c of chars) { units.push({ c, at }); at += c.c.length; }
    const hit = units.filter((u) => u.at >= start && u.at < end).map((u) => u.c);
    if (!hit.length) return text;
    const visible = hit.some((c) => c.ruby && !c.ruby.silent);
    const old = new Set(hit.map((c) => c.ruby).filter(Boolean));
    for (const c of chars) if (old.has(c.ruby)) c.ruby = undefined;
    const ruby = reading ? { text: reading, silent: !visible } : undefined;
    for (const c of hit) c.ruby = ruby;
    return Markup.fromChars(chars);
  }
  static rawAt(text, n) {
    let seen = 0;
    let at = 0;
    for (const m of text.matchAll(Markup.PATTERN)) {
      const gap = m.index - at;
      if (n <= seen + gap) return at + n - seen;
      seen += gap;
      const inner = m[4] === undefined ? (m[1] ?? m[5]) : Markup.plain(m[4]);
      if (n < seen + inner.length) return m[4] === undefined ? m.index : m.index + 2 + Markup.rawAt(m[4], n - seen);
      seen += inner.length;
      at = m.index + m[0].length;
    }
    return Math.min(text.length, at + n - seen);
  }
  static breakAt(text, pos) {
    for (const m of text.matchAll(Markup.PATTERN)) {
      const end = m.index + m[0].length;
      if (pos <= m.index || pos >= end) continue;
      if (m[4] === undefined || pos > end - 2) return end;
      return pos < m.index + 2 ? m.index : m.index + 2 + Markup.breakAt(m[4], pos - m.index - 2);
    }
    return pos;
  }
  static lines(value) {
    return value.replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "");
  }
  static safeCut(text, pos) {
    for (const m of text.matchAll(Markup.PATTERN)) if (pos > m.index && pos < m.index + m[0].length) return m.index + m[0].length;
    return pos;
  }
}
