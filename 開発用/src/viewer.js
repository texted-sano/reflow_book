(() => {
  "use strict";
  // ===== SETTINGS =====
  const VIEWER = {
    key: "textbook-reflow-view",
    sizes: [0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3, 4],
    skip: ".pg, .mk, .ref, rt, rp",
    blocks: "#book > h2, #book > h3, #book > h4, #book > p, .note p, .box h4, .box p, figcaption, th, td",
    units: "#book > :not(h1, .box, .pg, span), .box > *",
    dark: ["black", "yellow", "navy"],
    narrow: 700,
    edge: 8,
    here: 80,
    pace: { start: 0.0075, blend: 0.5, least: 600, min: 0.003, max: 0.02, rest: 250 },
    cost: [[/[、，]/, 3], [/[。．！？!?]/, 4], [/[0-9０-９]/, 3], [/[ゃゅょぁぃぅぇぉャュョァィゥェォ\s　「」『』（）()・]/, 0], [/[一-鿿々]/, 2]],
    text: { read: "読み上げる", reading: "読み上げを終わる", pause: "一時停止", resume: "続ける", noVoice: "この端末に日本語の音声が見つかりません。端末の設定で日本語の音声を追加してください。", noSpeech: "このブラウザーは読み上げに対応していません。", failed: "読み上げを始められませんでした。端末の音量と音声の設定を確かめてください。" }
  };
  const el = (id) => document.getElementById(id);
  const narrow = () => innerWidth <= VIEWER.narrow;

  // ===== DISPLAY =====
  class Display {
    constructor() {
      this.root = document.documentElement;
      this.state = { size: 2, side: !narrow(), theme: "white", invfig: false, kana: "", rate: "1", ...this.load() };
      this.themes = [...el("v-themes").children];
      this.words = [...document.querySelectorAll("#book .w")].map((node) => ({ node, html: node.innerHTML }));
      this.marks = [...document.querySelectorAll("#book .p")].map((node) => ({ node, html: node.innerHTML }));
      el("v-small").addEventListener("click", () => this.resize(-1));
      let small = narrow();
      addEventListener("resize", () => {
        if (narrow() !== small) { small = narrow(); this.state.side = !small; this.apply(); } else this.fit();
      });
      el("v-large").addEventListener("click", () => this.resize(1));
      el("v-side-open").addEventListener("click", () => { this.set({ side: true }); el("v-side-close").focus(); });
      el("v-side-close").addEventListener("click", () => { this.set({ side: false }); el("v-side-open").focus(); });
      el("v-themes").addEventListener("click", (e) => { const b = e.target.closest("[data-theme]"); if (b) this.set({ theme: b.dataset.theme }); });
      el("v-themes").addEventListener("keydown", (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const to = this.themes.at((this.themes.findIndex((b) => b.dataset.theme === this.state.theme) + step) % this.themes.length);
        this.set({ theme: to.dataset.theme });
        to.focus();
      });
      el("v-invfig").addEventListener("change", (e) => this.set({ invfig: e.target.checked }));
      el("v-kana").addEventListener("change", (e) => this.set({ kana: e.target.value }));
      this.apply();
    }
    load() {
      try {
        const { side, inv, ...saved } = JSON.parse(localStorage.getItem(VIEWER.key)) || {};
        if (inv && !saved.theme) saved.theme = "black";
        return narrow() || side === undefined ? saved : { ...saved, side };
      } catch { return {}; }
    }
    set(change) {
      const anchor = this.anchor();
      Object.assign(this.state, change);
      try { localStorage.setItem(VIEWER.key, JSON.stringify(this.state)); } catch {}
      this.apply();
      if (anchor) window.scrollBy(0, anchor.node.getBoundingClientRect().top - anchor.top);
    }
    anchor() {
      const node = [...document.querySelectorAll("#book > *, .box > *")].find((n) => n.getBoundingClientRect().bottom > VIEWER.edge);
      return node ? { node, top: node.getBoundingClientRect().top } : null;
    }
    fit() {
      const book = el("book");
      book.classList.remove("tight");
      book.classList.toggle("tight", this.root.scrollWidth > this.root.clientWidth);
    }
    resize(step) {
      this.set({ size: Math.min(VIEWER.sizes.length - 1, Math.max(0, this.state.size + step)) });
    }
    apply() {
      const s = this.state;
      const zoom = VIEWER.sizes[s.size] || 1;
      this.root.style.setProperty("--zoom", zoom);
      this.root.classList.toggle("side-off", !s.side);
      this.fit();
      el("size-now").textContent = `${Math.round(zoom * 100)}%`;
      el("v-small").disabled = s.size <= 0;
      el("v-large").disabled = s.size >= VIEWER.sizes.length - 1;
      if (!this.themes.some((b) => b.dataset.theme === s.theme)) s.theme = "white";
      const dark = VIEWER.dark.includes(s.theme);
      this.root.dataset.theme = s.theme;
      this.root.classList.toggle("dark", dark);
      for (const b of this.themes) { b.setAttribute("aria-checked", String(b.dataset.theme === s.theme)); b.tabIndex = b.dataset.theme === s.theme ? 0 : -1; }
      this.root.classList.toggle("invfig", s.invfig);
      el("v-invfig-box").hidden = !dark;
      el("v-invfig").checked = s.invfig;
      el("v-kana").value = s.kana;
      const kana = !!s.kana;
      this.root.classList.toggle("words", s.kana === "words");
      if (kana !== this.root.classList.contains("kana")) {
        this.root.classList.toggle("kana", kana);
        for (const w of this.words) if (kana) w.node.textContent = w.node.dataset.y; else w.node.innerHTML = w.html;
        for (const p of this.marks) if (kana) p.node.textContent = "　"; else p.node.innerHTML = p.html;
      }
    }
  }

  // ===== CONTENTS =====
  class Contents {
    constructor(display) {
      const list = el("toc-list");
      this.items = [];
      const above = [];
      for (const h of document.querySelectorAll("#book h2, #book h3, #book > h4")) {
        const li = document.createElement("li");
        const level = Number(h.tagName[1]);
        while (above.length && above[above.length - 1] >= level) above.pop();
        li.className = `d${above.length}`;
        above.push(level);
        const a = document.createElement("a");
        a.href = `#${h.id}`;
        const label = document.createElement("span");
        label.append(...h.cloneNode(true).childNodes);
        label.querySelectorAll("br").forEach((x) => x.replaceWith(" "));
        a.append(label);
        a.querySelectorAll("a").forEach((x) => x.replaceWith(...x.childNodes));
        a.addEventListener("click", () => { if (narrow()) display.set({ side: false }); });
        this.items.push({ h, a });
        li.append(a);
        list.append(li);
      }
      el("toc").hidden = !list.children.length;
      let waiting = false;
      addEventListener("scroll", () => {
        if (waiting) return;
        waiting = true;
        requestAnimationFrame(() => { waiting = false; this.track(); });
      }, { passive: true });
      this.track();
      if (location.protocol === "about:") document.addEventListener("click", (e) => {
        const a = e.target.closest('a[href^="#"]');
        if (!a) return;
        e.preventDefault();
        el(a.getAttribute("href").slice(1))?.scrollIntoView();
      });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && narrow() && display.state.side) display.set({ side: false }); });
    }
    track() {
      const now = this.items.findLast((x) => x.h.getBoundingClientRect().top <= VIEWER.here) || this.items[0];
      if (!now || now === this.now) return;
      const side = el("side");
      const box = side.getBoundingClientRect();
      const away = (r) => r.top < box.top + VIEWER.here || r.bottom > box.bottom;
      const was = this.now?.a.getBoundingClientRect();
      const watched = side.scrollTop > 0 && was?.height && !away(was);
      this.now?.a.removeAttribute("aria-current");
      this.now = now;
      now.a.setAttribute("aria-current", "true");
      const r = now.a.getBoundingClientRect();
      if (watched && away(r)) side.scrollTop += r.top - box.top - box.height / 2;
    }
  }

  // ===== SINGING COLOR =====
  class Singer {
    constructor(node) {
      this.node = node;
      node.classList.add("lit");
      this.steps = [];
      this.done = 0;
      this.spoken = "";
      this.total = 0;
      const kana = document.documentElement.classList.contains("kana");
      const cost = (t) => [...t].reduce((n, c) => n + (VIEWER.cost.find(([rule]) => rule.test(c))?.[1] ?? 1), 0);
      const add = (n, said, silent) => {
        const chars = [...n.data];
        const lit = document.createElement("span");
        lit.className = "sung";
        const part = { n, lit, text: n.data, k: 0 };
        n.before(lit);
        const from = this.spoken.length;
        if (!silent) this.spoken += n.data;
        const word = n.parentElement.closest(".w");
        const pace = !silent && word && !kana ? cost(word.dataset.y) / ([...said].length || 1) : 0;
        let k = 0;
        for (const c of chars) {
          k += c.length;
          this.total += silent ? 0 : pace || cost(c);
          this.steps.push({ part, k, end: this.total, at: from + (silent ? 0 : k - c.length) });
        }
        return part;
      };
      const baseOf = (n) => [...n.childNodes].map((x) => (x.nodeType === 3 ? x.data : x.nodeType === 1 && !x.matches(VIEWER.skip) ? baseOf(x) : "")).join("");
      const walk = (n, silent, fixed) => {
        if (n.nodeType === 3) {
          const word = n.parentElement.closest(".w");
          add(n, word ? baseOf(word) : n.data, silent || fixed);
          return;
        }
        if (n.nodeType !== 1 || n.matches("rp, rt")) return;
        if (n.matches("ruby")) {
          const first = this.steps.length;
          for (const x of [...n.childNodes]) walk(x, silent, fixed);
          const own = this.steps.slice(first);
          for (const rt of n.querySelectorAll("rt")) this.follow(rt.firstChild, own);
          return;
        }
        const mute = silent || n.matches(VIEWER.skip);
        const said = !mute && (n.matches(".p") ? "、" : !fixed && n.matches(".w") && (kana || n.dataset.f) ? n.dataset.y : "");
        const [first, at] = [this.steps.length, this.spoken.length];
        for (const x of [...n.childNodes]) walk(x, mute, fixed || !!said);
        if (!said) return;
        this.spoken += said;
        const own = this.steps.slice(first);
        const from = this.total;
        const whole = cost(said);
        own.forEach((s, i) => { s.end = from + (whole * (i + 1)) / own.length; s.at = at + Math.floor((said.length * i) / own.length); });
        this.total += whole;
      };
      for (const x of [...node.childNodes]) walk(x, false, false);
    }
    follow(n, own) {
      if (!n || !own.length) return;
      const lit = document.createElement("span");
      lit.className = "sung";
      n.before(lit);
      const part = { n, lit, text: n.data, k: 0 };
      own.forEach((s, i) => { (s.with ||= []).push({ part, k: Math.ceil((part.text.length * (i + 1)) / own.length) }); });
    }
    static paint(part, k) {
      part.lit.textContent = part.text.slice(0, k);
      part.n.data = part.text.slice(k);
    }
    to(cost) {
      const was = this.done;
      while (this.done < this.steps.length && (this.steps[this.done - 1]?.end || 0) <= cost) {
        const s = this.steps[this.done++];
        Singer.paint(s.part, s.k);
        for (const x of s.with || []) Singer.paint(x.part, x.k);
      }
      return this.done > was ? this.steps[this.done - 1].part.lit : null;
    }
    costAt(index) {
      const i = this.steps.findLastIndex((s) => s.at <= index);
      return i > 0 ? this.steps[i - 1].end : 0;
    }
    clear() {
      this.node.classList.remove("lit");
      for (const s of this.steps) for (const p of [s.part, ...(s.with || []).map((x) => x.part)]) { p.n.data = p.text; p.lit.remove(); }
    }
  }

  // ===== SPEECH =====
  class Reader {
    constructor(display) {
      this.display = display;
      this.at = -1;
      this.turn = 0;
      this.pace = VIEWER.pace.start;
      this.read = [];
      this.synth = window.speechSynthesis;
      el("v-read").addEventListener("click", () => (this.active ? this.stop() : this.start()));
      el("v-stop").addEventListener("click", () => this.stop());
      el("v-pause").addEventListener("click", () => (this.paused ? this.play(this.at) : this.pause()));
      el("v-prev").addEventListener("click", () => this.play(Math.max(0, this.at - 1)));
      el("v-next").addEventListener("click", () => this.play(this.at + 1));
      el("v-rate").value = display.state.rate;
      el("v-rate").addEventListener("change", (e) => { display.set({ rate: e.target.value }); if (this.active && !this.paused) this.play(this.at); });
      el("v-kana").addEventListener("change", () => { if (!this.active || !this.list) return; this.mark(null); if (this.paused) this.mark(this.list[this.at].node); else this.play(this.at); });
      el("book").addEventListener("click", (e) => {
        const s = e.target.closest(".s");
        if (this.active && s && !e.target.closest("a")) { const i = this.list.findIndex((x) => x.node === s); if (i >= 0) this.play(i); }
        if (!this.active && !e.target.closest("a, button") && getSelection().isCollapsed) this.pick(e.target.closest(VIEWER.units));
      });
      el("v-from").addEventListener("click", () => this.start());
      el("v-unpick").addEventListener("click", () => this.pick(null));
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") this.pick(null); });
      addEventListener("pagehide", () => this.synth?.cancel());
      this.synth?.getVoices();
    }
    pick(node) {
      const next = node === this.picked ? null : node;
      this.picked?.classList.remove("picked");
      this.picked = next;
      next?.classList.add("picked");
      el("from-here").hidden = !next;
    }
    collect() {
      this.list = [...document.querySelectorAll(VIEWER.blocks)].flatMap((b) => [...b.querySelectorAll(".s")]).filter((n, i, all) => all.indexOf(n) === i).map((node) => ({ node, text: Reader.textOf(node) })).filter((x) => /[\p{L}\p{N}]/u.test(x.text));
    }
    static textOf(node) {
      let out = "";
      const kana = document.documentElement.classList.contains("kana");
      const walk = (n) => {
        if (n.nodeType === 3) { out += n.data; return; }
        if (n.nodeType !== 1 || n.matches(VIEWER.skip)) return;
        if (n.matches(".p")) { out += "、"; return; }
        if (n.matches(".w") && (kana || n.dataset.f)) { out += n.dataset.y; return; }
        n.childNodes.forEach(walk);
      };
      walk(node);
      return out.trim();
    }
    message(text) {
      el("v-message").textContent = text;
      el("v-message").hidden = !text;
    }
    start() {
      this.active = true;
      el("player").hidden = false;
      el("v-read").textContent = VIEWER.text.reading;
      document.documentElement.classList.add("reading");
      if (narrow()) this.display.set({ side: false });
      if (!this.synth) { this.pick(null); this.message(VIEWER.text.noSpeech); return; }
      this.collect();
      const from = this.picked;
      this.pick(null);
      const first = this.list.findIndex((x) => (from ? from.contains(x.node) || from.compareDocumentPosition(x.node) & Node.DOCUMENT_POSITION_FOLLOWING : x.node.getBoundingClientRect().bottom > VIEWER.edge));
      this.play(from && first < 0 ? this.list.length : Math.max(0, first));
    }
    voice() {
      const all = this.synth.getVoices();
      const ja = all.filter((v) => /^ja/i.test(v.lang));
      this.message(all.length && !ja.length ? VIEWER.text.noVoice : "");
      return ja.find((v) => v.localService) || ja[0] || null;
    }
    play(i) {
      if (i >= this.list.length) { this.stop(); return; }
      const turn = ++this.turn;
      this.synth.cancel();
      this.at = i;
      this.paused = false;
      el("v-pause").textContent = VIEWER.text.pause;
      const item = this.list[i];
      this.mark(item.node);
      const u = new SpeechSynthesisUtterance(this.singer.spoken.trim());
      u.lang = "ja-JP";
      const voice = this.voice();
      if (voice) u.voice = voice;
      u.rate = Number(el("v-rate").value);
      const lead = this.singer.spoken.length - this.singer.spoken.trimStart().length;
      const live = () => turn === this.turn && !this.paused;
      u.onstart = () => { if (live()) this.sing(turn, u.rate); };
      u.onboundary = (e) => { if (live() && this.beat) this.keep(this.singer.costAt(e.charIndex + lead)); };
      u.onend = () => {
        if (!live()) return;
        const wait = this.singer.done < this.singer.steps.length || Reader.unitOf(this.list[i + 1]?.node) !== Reader.unitOf(item.node);
        if (this.beat) this.keep(this.singer.total);
        this.singer.to(Infinity);
        if (wait) setTimeout(() => { if (live()) this.play(i + 1); }, VIEWER.pace.rest); else this.play(i + 1);
      };
      u.onerror = (e) => { if (turn === this.turn && !/interrupted|canceled/.test(e.error)) { this.pause(); if (el("v-message").hidden) this.message(VIEWER.text.failed); } };
      this.utterance = u;
      this.synth.speak(u);
    }
    sing(turn, rate) {
      const now = performance.now();
      this.beat = { from: now, at: now, cost: 0, rate };
      const step = () => {
        if (turn !== this.turn || !this.beat) return;
        const { at, cost } = this.beat;
        const lit = this.singer.to(cost + (performance.now() - at) * this.pace * rate);
        if (lit) this.show(lit);
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
    keep(cost) {
      const { least, blend, min, max } = VIEWER.pace;
      const { from, rate } = this.beat;
      const now = performance.now();
      if (cost > 0 && now - from > least) this.pace = Math.min(max, Math.max(min, this.pace * (1 - blend) + (cost / (now - from) / rate) * blend));
      this.beat = { from, at: now, cost, rate };
      this.singer.to(cost);
    }
    show(lit) {
      const r = lit.getBoundingClientRect();
      if (r.height && r.bottom > innerHeight - VIEWER.edge) lit.scrollIntoView({ block: "center" });
    }
    static unitOf(node) {
      return node?.closest(VIEWER.units);
    }
    mark(node) {
      const before = (s) => node && Reader.unitOf(s.node) === Reader.unitOf(node) && s.node.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
      const all = [...this.read, ...(this.singer ? [this.singer] : [])];
      this.read = all.filter(before);
      for (const s of all) if (this.read.includes(s)) s.to(Infinity); else s.clear();
      this.singer = this.beat = null;
      document.querySelector(".now")?.classList.remove("now");
      if (!node) return;
      this.singer = new Singer(node);
      node.classList.add("now");
      const r = node.getBoundingClientRect();
      if (r.top < VIEWER.edge || r.bottom > innerHeight - VIEWER.edge) node.scrollIntoView({ block: "center" });
    }
    pause() {
      this.paused = true;
      this.turn++;
      this.synth.cancel();
      el("v-pause").textContent = VIEWER.text.resume;
    }
    stop() {
      this.active = false;
      this.turn++;
      this.synth?.cancel();
      this.mark(null);
      this.message("");
      el("player").hidden = true;
      el("v-read").textContent = VIEWER.text.read;
      document.documentElement.classList.remove("reading");
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const display = new Display();
    new Contents(display);
    new Reader(display);
  });
})();
