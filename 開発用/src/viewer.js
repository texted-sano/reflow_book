(() => {
  "use strict";
  // ===== SETTINGS =====
  const VIEWER = {
    key: "textbook-reflow-view",
    sizes: [0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3, 4],
    skip: ".pg, .back, .mk, .ref, rt, rp",
    blocks: "#book > h2, #book > h3, #book > h4, #book > p, .note p, .box h4, .box p, figcaption, th, td",
    narrow: 700,
    edge: 8,
    here: 80,
    text: { read: "読み上げる", reading: "読み上げを終わる", pause: "一時停止", resume: "続ける", noVoice: "この端末に日本語の音声が見つかりません。端末の設定で日本語の音声を追加してください。", noSpeech: "このブラウザーは読み上げに対応していません。", failed: "読み上げを始められませんでした。端末の音量と音声の設定を確かめてください。" }
  };
  const el = (id) => document.getElementById(id);
  const narrow = () => innerWidth <= VIEWER.narrow;

  // ===== DISPLAY =====
  class Display {
    constructor() {
      this.root = document.documentElement;
      this.state = { size: 2, side: !narrow(), inv: false, invfig: false, kana: "", rate: "1", ...this.load() };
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
      el("v-inv").addEventListener("change", (e) => this.set({ inv: e.target.checked }));
      el("v-invfig").addEventListener("change", (e) => this.set({ invfig: e.target.checked }));
      el("v-kana").addEventListener("change", (e) => this.set({ kana: e.target.value }));
      this.apply();
    }
    load() {
      try {
        const { side, ...saved } = JSON.parse(localStorage.getItem(VIEWER.key)) || {};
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
      this.root.classList.toggle("inv", s.inv);
      this.root.classList.toggle("invfig", s.invfig);
      el("v-inv").checked = s.inv;
      el("v-invfig-box").hidden = !s.inv;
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
      this.now?.a.removeAttribute("aria-current");
      this.now = now;
      now.a.setAttribute("aria-current", "true");
      const [side, r] = [el("side"), now.a.getBoundingClientRect()];
      const box = side.getBoundingClientRect();
      if (r.height && (r.top < box.top + VIEWER.here || r.bottom > box.bottom)) side.scrollTop += r.top - box.top - box.height / 2;
    }
  }

  // ===== SPEECH =====
  class Reader {
    constructor(display) {
      this.display = display;
      this.at = -1;
      this.turn = 0;
      this.synth = window.speechSynthesis;
      el("v-read").addEventListener("click", () => (this.active ? this.stop() : this.start()));
      el("v-stop").addEventListener("click", () => this.stop());
      el("v-pause").addEventListener("click", () => (this.paused ? this.play(this.at) : this.pause()));
      el("v-prev").addEventListener("click", () => this.play(Math.max(0, this.at - 1)));
      el("v-next").addEventListener("click", () => this.play(this.at + 1));
      el("v-rate").value = display.state.rate;
      el("v-rate").addEventListener("change", (e) => { display.set({ rate: e.target.value }); if (this.active && !this.paused) this.play(this.at); });
      el("book").addEventListener("click", (e) => {
        const s = e.target.closest(".s");
        if (this.active && s && !e.target.closest("a")) { const i = this.list.findIndex((x) => x.node === s); if (i >= 0) this.play(i); }
      });
      addEventListener("pagehide", () => this.synth?.cancel());
      this.synth?.getVoices();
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
      if (!this.synth) { this.message(VIEWER.text.noSpeech); return; }
      this.collect();
      const first = this.list.findIndex((x) => x.node.getBoundingClientRect().bottom > VIEWER.edge);
      this.play(Math.max(0, first));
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
      const u = new SpeechSynthesisUtterance(Reader.textOf(item.node));
      u.lang = "ja-JP";
      const voice = this.voice();
      if (voice) u.voice = voice;
      u.rate = Number(el("v-rate").value);
      u.onend = () => { if (turn === this.turn && !this.paused) this.play(i + 1); };
      u.onerror = (e) => { if (turn === this.turn && !/interrupted|canceled/.test(e.error)) { this.pause(); if (el("v-message").hidden) this.message(VIEWER.text.failed); } };
      this.utterance = u;
      this.synth.speak(u);
    }
    mark(node) {
      document.querySelector(".now")?.classList.remove("now");
      if (!node) return;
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
