/* ============================================================
   sayword.js - "Say the Word" engine (kindergarten)
   One picture + "What color?" -> the child says the word.
   Right = happy response, wrong = gentle "oh no" response.
   No boss, no hearts. Every word is asked `repeats` times.
   Needs: sayword.css (same folder)
   Each game page only supplies its own data via SayWord.start({...})
   An item can have its own  prompt:"What fruit?"  (used for review units)
   Optional theme settings in SayWord.start({...}):
     heroA:"hsami", heroB:"hkevin"   (hero picture names, default sh1 / kh1)
     praise:[...], sad:[...]          (words shown for right / wrong)
     confetti:["🎃","🦇"]             (falling emoji after a right answer)
   ============================================================ */
const SayWord = (() => {
  /* ---------------- defaults (override any of these in a game page) ---------------- */
  const DEFAULTS = {
    imgPath: "../images/",
    items: [], // [{ word:"red", key:"red", hex:"#e53935", heard:["read"], prompt:"What color?" }]  (or emoji:"🍎")
    repeats: 2, // every word is asked this many times (6 words x 2 = 12 questions)
    tries: 1, // 1 = one chance per question
    prompt: "What color?", // the English question (an item's own prompt overrides this)
    topicJp: "いろ", // used in the instructions
    howTo: null, // optional: replace the 3 instruction steps (array of {icon, text})
  };

  let HERO_A = "sh1"; // Sami (change per page with heroA)
  let HERO_B = "kh1"; // Kevin (change per page with heroB)
  let PRAISE = ["Great!", "Awesome!", "Super!", "Fantastic!", "Wow!", "Perfect!"];
  let SAD = ["Oh no!", "Uh-oh!", "Try again next time!"];
  const MANNER_NOTE = "おうちで あそぶ ときは、マナーモードを オフに して、おとを だしてね！ 🔊";
  const TEACHER_NOTE =
    "Teacher note: the mic needs HTTPS and a browser with speech recognition (Chrome / Safari). " +
    "iPhone home-screen apps can block it. If the mic is not available the game automatically " +
    "switches to a 'say it, then tap ✔' button. Add ?mic=off to the page address to always use the tap button.";

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MIC_OFF = new URLSearchParams(location.search).get("mic") === "off";

  let cfg = null;
  let app = null;
  let state = {};

  /* ---------------- helpers ---------------- */
  const $ = (id) => document.getElementById(id);
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const esc = (s) =>
    String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function restartAnim(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  /* every word `repeats` times, shuffled, never the same word twice in a row */
  function buildOrder() {
    const pool = [];
    for (let r = 0; r < cfg.repeats; r++) cfg.items.forEach((it) => pool.push(it));
    let best = shuffle(pool);
    for (let t = 0; t < 200; t++) {
      const s = shuffle(pool);
      if (s.every((it, i) => i === 0 || it !== s[i - 1])) return s;
      best = s;
    }
    return best;
  }

  /* a picture for an item: image file, with a colour swatch / emoji as backup */
  function pic(it) {
    if (it.emoji) return `<span class="cat-emoji">${it.emoji}</span>`;
    return `<img src="${cfg.imgPath}${esc(it.key || it.word)}.png" alt="" data-hex="${esc(it.hex || "")}" />`;
  }
  function fixImages(root) {
    root.querySelectorAll("img[data-hex]").forEach((img) => {
      const swap = () => {
        const hex = img.dataset.hex;
        const span = document.createElement("span");
        if (hex) {
          span.className = "color-swatch";
          span.style.background = hex;
        } else {
          span.className = "cat-emoji";
          span.textContent = "❓";
        }
        img.replaceWith(span);
      };
      if (img.complete && img.naturalWidth === 0) swap();
      else img.onerror = swap;
    });
  }
  function heroImg(name, cls = "") {
    return `<img class="${cls}" src="${cfg.imgPath}${name}.png" alt="" onerror="this.style.visibility='hidden'" />`;
  }

  /* ---------------- text to speech ---------------- */
  function speakText(text, lang = "en-US", rate = 0.85) {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    window.speechSynthesis.speak(u);
  }

  /* ---------------- speech recognition ---------------- */
  function listenOnce() {
    return new Promise((resolve) => {
      if (!SR) return resolve({ status: "unsupported" });
      let rec;
      try {
        rec = new SR();
      } catch (e) {
        return resolve({ status: "unsupported" });
      }
      const alts = [];
      let done = false;
      let timer = null;
      const finish = (r) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          rec.abort();
        } catch (e) {}
        resolve(r);
      };
      rec.lang = "en-US";
      rec.interimResults = false;
      rec.maxAlternatives = 5;
      rec.continuous = false;
      rec.onresult = (e) => {
        for (const res of e.results) for (let i = 0; i < res.length; i++) alts.push(res[i].transcript);
      };
      rec.onerror = (e) => {
        if (e.error === "no-speech" || e.error === "aborted") return;
        finish({ status: "error", error: e.error });
      };
      rec.onend = () => finish(alts.length ? { status: "heard", alts } : { status: "none" });
      timer = setTimeout(() => {
        try {
          rec.stop();
        } catch (e) {}
      }, 6000);
      try {
        rec.start();
      } catch (e) {
        finish({ status: "error", error: String(e) });
      }
    });
  }

  const norm = (s) => String(s).toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  /* kind to small children: accepts the word inside a phrase, listed look-alikes, and 1-letter slips */
  function heardMatches(alts, item) {
    const targets = [item.word, ...(item.heard || [])].map(norm);
    const others = cfg.items
      .filter((x) => x !== item)
      .flatMap((x) => [x.word, ...(x.heard || [])])
      .map(norm);
    for (const a of alts) {
      const n = norm(a);
      const padded = ` ${n} `;
      if (targets.some((t) => padded.includes(` ${t} `))) return true;
      for (const tok of n.split(" ")) {
        if (tok.length < 4 || others.includes(tok)) continue;
        if (targets.some((t) => t.length >= 4 && lev(tok, t) <= 1)) return true;
      }
    }
    return false;
  }

  /* ---------------- sound effects ---------------- */
  let audioCtx = null;
  function getCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
  }
  function tone(freq, start, dur, vol, type = "triangle") {
    const ctx = getCtx();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    osc.connect(g);
    g.connect(ctx.destination);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }
  function playRight() {
    const t = getCtx().currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, t + i * 0.08, 0.22, 0.2));
  }
  function playWrong() {
    const t = getCtx().currentTime;
    tone(220, t, 0.25, 0.18, "sawtooth");
    tone(165, t + 0.2, 0.4, 0.18, "sawtooth");
  }
  function playClick() {
    tone(660, getCtx().currentTime, 0.08, 0.12, "square");
  }
  function playFanfare() {
    const t = getCtx().currentTime;
    /* melody: [seconds, frequency, length] - a bouncy C-major tune */
    const melody = [
      [0.0, 523.25, 0.16],
      [0.16, 659.25, 0.16],
      [0.32, 783.99, 0.16],
      [0.48, 1046.5, 0.3],
      [0.84, 783.99, 0.14],
      [0.98, 1046.5, 0.14],
      [1.12, 1318.51, 0.34],
      [1.56, 1174.66, 0.16],
      [1.72, 1318.51, 0.16],
      [1.88, 1567.98, 0.22],
    ];
    melody.forEach(([s, f, d]) => tone(f, t + s, d, 0.22));
    /* bouncy bass underneath */
    [[0.0, 261.63], [0.48, 196.0], [0.98, 261.63], [1.56, 196.0]].forEach(([s, f]) =>
      tone(f, t + s, 0.4, 0.16),
    );
    /* big happy final chord */
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f) => tone(f, t + 2.15, 1.1, 0.14));
    tone(130.81, t + 2.15, 1.1, 0.18);
    /* sparkles on top */
    for (let i = 0; i < 8; i++) tone(2093 + (i % 3) * 262, t + 2.2 + i * 0.09, 0.18, 0.05, "sine");
  }

  function launchConfetti(n) {
    document.querySelector(".confetti")?.remove();
    const box = document.createElement("div");
    box.className = "confetti";
    const bits = cfg.confetti || ["🎉", "⭐", "🌟", "✨", "🎊", "🍀"];
    for (let i = 0; i < n; i++) {
      const s = document.createElement("span");
      s.textContent = pick(bits);
      s.style.left = Math.random() * 100 + "%";
      s.style.animationDuration = 2.2 + Math.random() * 2.2 + "s";
      s.style.animationDelay = Math.random() * 0.8 + "s";
      s.style.fontSize = 1.2 + Math.random() * 1.2 + "rem";
      box.appendChild(s);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 6000);
  }

  /* ---------------- 1. instructions ---------------- */
  function renderIntro() {
    state.screen = "intro";
    const steps = cfg.howTo || [
      { icon: "👀", text: "えを みてね！" },
      { icon: "🎤", text: "マイクを おしてね！" },
      { icon: "🗣️", text: "えいごで いってね！" },
    ];
    const say =
      "えを みてね。 マイクを おしてね。 えいごで いってね。 あっていたら、ハッピー！ ちがったら、ざんねん！";
    app.innerHTML = `
      <div class="intro">
        <div class="intro-title">${esc(cfg.title)}</div>
        <div class="intro-heroes">${heroImg(HERO_A)}${heroImg(HERO_B)}</div>
        <div class="how">
          ${steps
            .map(
              (s, i) => `
            <div class="how-step" style="animation-delay:${(0.2 + i * 0.5).toFixed(1)}s">
              <span class="how-num">${i + 1}</span>
              <span class="how-icon">${s.icon}</span>
              <span class="how-text">${s.text}</span>
            </div>`,
            )
            .join("")}
        </div>
        <button class="speak-btn big" id="introSpeak" aria-label="Listen">🔊</button>
        <p class="manner">${MANNER_NOTE}</p>
        <div class="btn-row">
          <button class="btn pulse" id="startBtn">Start!<small>はじめる！</small></button>
        </div>
        <p class="teacher-note">${TEACHER_NOTE}</p>
      </div>`;
    $("introSpeak").onclick = () => speakText(say, "ja-JP", 0.9);
    setTimeout(() => {
      if (state.screen === "intro") speakText(say, "ja-JP", 0.9);
    }, 500);
    $("startBtn").onclick = () => {
      window.speechSynthesis && window.speechSynthesis.cancel();
      playClick();
      startGame();
    };
  }

  /* ---------------- 2. the game ---------------- */
  function resetState() {
    state = {
      screen: "intro",
      order: buildOrder(),
      idx: 0,
      score: 0,
      micMode: SR && !MIC_OFF ? "mic" : "self",
      listening: false,
      q: null,
    };
  }

  function startGame() {
    resetState();
    state.screen = "game";
    renderGameShell();
    nextQuestion();
  }

  function renderGameShell() {
    app.innerHTML = `
      <div class="top-bar">
        <span class="progress-text" id="progText"></span>
        <div class="progress-bar"><div id="progFill"></div></div>
        <span class="score" id="scoreText"></span>
      </div>
      <div class="stage">
        ${heroImg(HERO_A, "hero")}
        <div class="pic-box" id="picBox"></div>
        ${heroImg(HERO_B, "hero")}
      </div>
      <div id="qPanel"></div>`;
  }

  function updateTop() {
    const total = state.order.length;
    $("progText").textContent = `${Math.min(state.idx + 1, total)} / ${total}`;
    $("progFill").style.width = `${(state.idx / total) * 100}%`;
    $("scoreText").textContent = `⭐ ${state.score}`;
  }

  function speakAreaHtml() {
    if (state.micMode === "mic")
      return `<button class="mic-btn" id="micBtn"><span class="mic-ico">🎤</span><small>おして はなそう！</small></button>
              <div class="heard" id="heard"></div>`;
    return `<p class="question-jp">えいごで いってから、ボタンを おしてね！</p>
            <button class="btn green" id="saidBtn">いえた！ ✔</button>`;
  }

  function nextQuestion() {
    if (state.idx >= state.order.length) return renderResult();
    const item = state.order[state.idx];
    const promptText = item.prompt || cfg.prompt; // per-item question, else the page's question
    const q = { item, tries: 0, nones: 0, done: false };
    state.q = q;
    state.listening = false;
    updateTop();

    const box = $("picBox");
    box.className = "pic-box";
    box.innerHTML = pic(item);
    fixImages(box);
    document.querySelectorAll(".stage .hero").forEach((h) => h.classList.remove("cheer", "hurt"));

    $("qPanel").innerHTML = `
      <div class="question-en">${esc(promptText)}
        <button class="speak-btn" id="qSpeak" aria-label="Listen">🔊</button>
      </div>
      <div id="speakArea">${speakAreaHtml()}</div>
      <div class="feedback" id="feedback"></div>`;
    $("qSpeak").onclick = () => speakText(promptText);
    wireSpeak(q);
    setTimeout(() => {
      if (state.q === q && !q.done) speakText(promptText);
    }, 300);
  }

  function setFb(text, cls) {
    const fb = $("feedback");
    if (!fb) return;
    fb.textContent = text;
    fb.className = "feedback" + (cls ? " " + cls : "");
  }

  function wireSpeak(q) {
    const mb = $("micBtn");
    if (mb) mb.onclick = () => onMic(q);
    const sb = $("saidBtn");
    if (sb) sb.onclick = () => right(q);
  }

  function useSelfCheck(q, msg) {
    state.micMode = "self";
    $("speakArea").innerHTML = speakAreaHtml();
    wireSpeak(q);
    setFb(msg, "soft");
  }

  async function onMic(q) {
    if (state.listening || state.q !== q || q.done) return;
    state.listening = true;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    const mb = $("micBtn");
    mb.classList.add("listening");
    mb.querySelector("small").textContent = "はなしてね！";
    setFb("", "");
    const res = await listenOnce();
    state.listening = false;
    if (state.q !== q || q.done) return;
    const mb2 = $("micBtn");
    if (mb2) {
      mb2.classList.remove("listening");
      mb2.querySelector("small").textContent = "おして はなそう！";
    }

    if (res.status === "error" || res.status === "unsupported")
      return useSelfCheck(q, "マイクが つかえないよ。いってから ボタンを おしてね！");

    if (res.status === "none") {
      q.nones++;
      if (q.nones >= 2) return useSelfCheck(q, "きこえないときは、ボタンを おしてね！");
      return setFb("きこえなかったよ。もういちど！", "soft");
    }

    const heard = $("heard");
    if (heard) heard.textContent = `“${res.alts[0]}”`;
    if (heardMatches(res.alts, q.item)) return right(q);

    q.tries++;
    if (q.tries < cfg.tries) {
      setFb("おしい！ もういちど！", "bad");
      speakText(q.item.word);
      return;
    }
    wrong(q);
  }

  /* ---- positive response ---- */
  function right(q) {
    if (q.done) return;
    q.done = true;
    state.score++;
    playRight();
    const praise = pick(PRAISE);
    $("scoreText").textContent = `⭐ ${state.score}`;
    $("speakArea").innerHTML = `<div class="word-big">${esc(q.item.word)}</div>`;
    setFb(praise + " 🎉", "good");
    restartAnim($("picBox"), "right");
    document.querySelectorAll(".stage .hero").forEach((h) => restartAnim(h, "cheer"));
    launchConfetti(14);
    speakText(praise);
    state.idx++;
    setTimeout(() => {
      if (state.q === q) nextQuestion();
    }, 1700);
  }

  /* ---- negative response ---- */
  function wrong(q) {
    if (q.done) return;
    q.done = true;
    playWrong();
    restartAnim($("picBox"), "wrong");
    document.querySelectorAll(".stage .hero").forEach((h) => restartAnim(h, "hurt"));
    setFb(pick(SAD) + " 😢", "bad");
    $("speakArea").innerHTML = `
      <div class="word-big">${esc(q.item.word)}</div>
      <div class="btn-row"><button class="btn" id="nextBtn">つぎへ ▶</button></div>`;
    setTimeout(() => speakText(q.item.word), 500);
    state.idx++;
    $("nextBtn").onclick = () => nextQuestion();
  }

  /* ---------------- 3. results ---------------- */
  function renderResult() {
    state.screen = "result";
    state.q = null;
    const total = state.order.length;
    const s = state.score;
    const starCount = s >= total * 0.9 ? 3 : s >= total * 0.6 ? 2 : 1;
    const stars = [0, 1, 2].map((i) => `<span>${i < starCount ? "⭐" : "☆"}</span>`).join("");
    const msg =
      starCount === 3
        ? "すごい！ ぜんぶ じょうずに いえたね！"
        : starCount === 2
          ? "よく できました！ もういちど やってみよう！"
          : "がんばったね！ もういちど やってみよう！";
    playFanfare();
    launchConfetti(36);
    app.innerHTML = `
      <div class="result">
        <div class="result-title">Good job!</div>
        <div class="stars">${stars}</div>
        <div class="result-row">${heroImg(HERO_A)}${heroImg(HERO_B)}</div>
        <div class="result-score">${s} / ${total}</div>
        <p class="result-msg">${msg}</p>
        <div class="btn-row">
          <button class="btn pulse" id="againBtn">もういちど<small>Play again</small></button>
        </div>
      </div>`;
        setTimeout(() => {
      if (state.screen === "result") speakText(starCount === 3 ? "Great job!" : "Good job!");
    }, 2600);
    $("againBtn").onclick = () => startGame();
  }

  /* ---------------- public: start the game ---------------- */
  function start(userCfg) {
    cfg = { title: "Say the Word", ...DEFAULTS, ...userCfg };
    if (cfg.heroA) HERO_A = cfg.heroA;
    if (cfg.heroB) HERO_B = cfg.heroB;
    if (cfg.praise) PRAISE = cfg.praise;
    if (cfg.sad) SAD = cfg.sad;
    app = $("app");
    resetState();
    renderIntro();
  }

  return { start };
})();