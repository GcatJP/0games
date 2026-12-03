/* ============================================================
   kinder.js  -  boss-battle engine for the kindergarten games
   Used by game1.html ... game20.html (each page only supplies
   its own data via Kinder.start({...})).
   Needs: kinder.css (same folder)
   Round types:  "listen"  hear a word, tap 1 of 4 pictures
                 "yesno"   1 picture + a spoken word, green Yes / red No
                 "memory" see 2 pictures for 4 seconds, they flip, hear a word, tap the matching card.
   ============================================================ */
const Kinder = (() => {
  /* ---------------- defaults (override any of these in a game page) ---------------- */
  const DEFAULTS = {
    imgPath: "../images/", // where the pictures live
    hearts: 5,
    hitsPerRound: 6, // shorter rounds for little kids
    optionCount: 4, // pictures in the "listen" round
    monsterPrefix: "1mon",
    monsterSets: ["1mon", "2mon", "3mon", "4mon"], // one is picked at random each game
    bossName: "Monster",
    bossNames: {
      "1mon": ["Godzilla Monster"],
      "2mon": ["House Monster"],
      "3mon": ["Pink Monster"],
      "4mon": ["Mushroom Monster"],
    },
    items: [], // [{ word:"red", key:"red", hex:"#e53935", heard:["read"] }]
    rounds: ["listen", "yesno", "speak"], // or objects: { type:"speak", prompt:"What color?", lines:[...], say:"..." }
    heading: "えいごを おぼえよう！", // study page title (hiragana only)
    topicJp: "えいご", // "...を おぼえて！"
    speakPrompt: "What color?",
    story: null, // optional array of intro lines (hiragana only)
  };

  const HERO_A = "sh1"; // Sami
  const HERO_B = "kh1"; // Kevin
  const HIT_WORDS = ["POW!", "BAM!", "WHAM!", "ZAP!", "BOOM!", "SMASH!"];
  const PRAISE = ["Great!", "Awesome!", "Super!", "Nice hit!", "Fantastic!", "Wow!"];
  const MUSIC_BPM = [130, 140, 150];
  const MANNER_NOTE =
    "おうちで あそぶ ときは、マナーモードを オフに して、おとを だしてね！ 🔊";

  /* speech recognition (the "speak" round) */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MIC_OFF = new URLSearchParams(location.search).get("mic") === "off";

  /* explanation text for each round type (hiragana + katakana only, no kanji) */
  const ROUND_BASE = {
    listen: {
      icon: "👂",
      short: "きいて えらぶ",
      title: "👂 Listen!",
      lines: ["おとを きいてね。", "おなじ えを タップ！"],
      say: "おとを きいてね。 おなじ えを タップ！",
    },
    yesno: {
      icon: "🟢🔴",
      short: "Yes か No",
      title: "Yes or No?",
      lines: [
        "えと おとは おなじ？",
        'おなじ なら <b class="yes-txt">みどり</b> の Yes！',
        'ちがう なら <b class="no-txt">あか</b> の No！',
      ],
      say: "えと おとは おなじ？ おなじ なら みどりの イエス。 ちがう なら あかい ノー。",
    },
        memory: {
      icon: "🃏",
      short: "おぼえて えらぶ",
      title: "🃏 Remember!",
      lines: [
        "ふたつの えを よく みてね！",
        "カードが うらがえしに なるよ。",
        "おとを きいて、おなじ カードを タップ！",
        "ちがうと モンスターが こうげき！",
      ],
      say: "ふたつの えを よく みてね。 カードが うらがえしに なるよ。 おとを きいて、おなじ カードを タップ！ ちがうと モンスターが こうげき！",
    },
    speak: {
      icon: "🎤",
      short: "はなす",
      title: "🎤 Speak!",
      lines: ["えいごで こたえてね！", "マイクを おして はなそう！"],
      say: "えいごで こたえてね。 マイクを おして はなそう！",
      note:
        "Teacher note: the mic needs HTTPS and a browser with speech recognition (Chrome / Safari). " +
        "iPhone home-screen apps can block it. If the mic is not available the game automatically " +
        "switches to a 'say it, then tap ✔' button. Add ?mic=off to the page address to always use the tap button.",
    },
  };

  let cfg = null;
  let app = null;
  let state = {};
  let studied = new Set();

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
  const sample = (arr, n) => shuffle(arr).slice(0, n);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const esc = (s) =>
    String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    /* "speak" (old speaking round) and "memory" both become the memory game.
     Any prompt / lines / say written in the game files for that round is ignored. */
  const rounds = () =>
    cfg.rounds.map((r) => {
      const t = typeof r === "string" ? r : r.type;
      if (t === "speak" || t === "memory") return { type: "memory" };
      return typeof r === "string" ? { type: r } : r;
    });
  function roundInfo(rd) {
    const base = ROUND_BASE[rd.type] || ROUND_BASE.listen;
    const info = { ...base };
    if (rd.type === "speak") {
      info.lines = [
        `<span class="en">${esc(rd.prompt || cfg.speakPrompt)}</span> と きかれるよ。`,
        ...base.lines,
      ];
    }
    if (rd.lines) info.lines = rd.lines;
    if (rd.say) info.say = rd.say;
    if (rd.note !== undefined) info.note = rd.note;
    return info;
  }

  /* a picture for an item: image file, with a colour swatch / emoji as backup */
  function pic(it) {
    if (it.emoji) return `<span class="cat-emoji">${it.emoji}</span>`;
    const fb = it.hex
      ? `<span class=&quot;color-swatch&quot; style=&quot;background:${it.hex}&quot;></span>`
      : "";
    return `<img src="${cfg.imgPath}${it.key || it.word}.png" alt="" onerror="this.outerHTML='${fb}'" />`;
  }

  function monSrc(n) {
    return `${cfg.imgPath}${cfg.monsterPrefix}${n}.png`;
  }
  function bossNameOf(n) {
    const names = cfg.bossNames;
    const list = Array.isArray(names) ? names : (names || {})[cfg.monsterPrefix] || [];
    return list[n - 1] ?? list[0] ?? cfg.bossName ?? "";
  }
  function monImgTag(n, id) {
    return `<img ${id ? `id="${id}"` : ""} src="${monSrc(n)}" alt="monster" onerror="this.outerHTML='<div style=&quot;font-size:7rem&quot;>👾</div>'" />`;
  }
  function heroImg(name) {
    return `<img src="${cfg.imgPath}${name}.png" alt="" onerror="this.style.display='none'" />`;
  }
  function restartAnim(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  /* ---------------- speaking (text to speech) ---------------- */
  function speakText(text, lang = "en-US", rate = 0.85) {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = rate;
    window.speechSynthesis.speak(utter);
  }

  /* ---------------- listening (speech recognition) ---------------- */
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
        if (e.error === "no-speech" || e.error === "aborted") return; /* onend answers "none" */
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
  function playTone(freq, startTime, duration, gainPeak, type = "triangle") {
    const ctx = getCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    osc.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }
  function playSweep(from, to, duration, gainPeak, type = "square") {
    const ctx = getCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, now);
    osc.frequency.exponentialRampToValueAtTime(to, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
  function playGemSound() {
    const now = getCtx().currentTime;
    playTone(880, now, 0.15, 0.18);
    playTone(1318.5, now + 0.07, 0.2, 0.18);
  }
  function playHitSound() {
    const now = getCtx().currentTime;
    playSweep(520, 70, 0.25, 0.25, "square");
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => playTone(f, now + 0.05 + i * 0.07, 0.2, 0.14));
  }
  function playRoarSound() {
    playSweep(170, 45, 0.55, 0.28, "sawtooth");
    const now = getCtx().currentTime;
    playTone(196, now, 0.18, 0.1);
    playTone(155, now + 0.08, 0.2, 0.1);
  }
  function playRoundClearSound() {
    const now = getCtx().currentTime;
    [523.25, 659.25, 783.99, 659.25, 783.99, 1046.5].forEach((f, i) =>
      playTone(f, now + i * 0.11, 0.25, 0.2),
    );
  }
  function playFightSound() {
    const now = getCtx().currentTime;
    playTone(392, now, 0.15, 0.2, "square");
    playTone(392, now + 0.16, 0.15, 0.2, "square");
    playTone(587.33, now + 0.32, 0.35, 0.22, "square");
  }
  function playWinFanfare() {
    const now = getCtx().currentTime;
    const notes = [523.25, 523.25, 659.25, 783.99, 1046.5, 1318.51, 1046.5, 1318.51, 1567.98];
    const times = [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1.0, 1.15, 1.35];
    notes.forEach((f, i) => playTone(f, now + times[i], 0.35, 0.22));
  }
  function playGameOverSound() {
    const now = getCtx().currentTime;
    [392, 349.23, 329.63, 261.63].forEach((f, i) => playTone(f, now + i * 0.2, 0.3, 0.16));
  }

  /* ---------------- background music ---------------- */
  const Music = (() => {
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const STEPS = 32;
    const VOL = 0.6;
    const TRACKS = {
      story: {
        bpm: 108,
        roots: [45, 45, 41, 40],
        chords: [[57, 60, 64], [57, 60, 64], [53, 57, 60], [52, 56, 59]],
        bassType: "sawtooth",
        leadType: "triangle",
        leadEvery: 2,
        drums: "sparse",
      },
      battle: {
        bpm: 140,
        roots: [45, 41, 43, 40],
        chords: [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 56, 59]],
        bassType: "square",
        leadType: "square",
        leadEvery: 1,
        drums: "full",
      },
            "halloween-story": {
        bpm: 84,
        roots: [45, 46, 45, 44],
        chords: [[57, 60, 64], [58, 62, 65], [57, 60, 64], [56, 59, 62]],
        bassType: "triangle",
        leadType: "sine",
        leadEvery: 2,
        drums: "sparse",
      },
      "halloween-battle": {
        bpm: 128,
        roots: [45, 46, 45, 51],
        chords: [[57, 60, 64], [58, 62, 65], [57, 60, 64], [51, 54, 57]],
        bassType: "sawtooth",
        leadType: "square",
        leadEvery: 1,
        drums: "full",
      },
           "christmas-story": { bpm: 92, bars: "CCCCFCCGCCCCFCGC", fixedBpm: true },
      "christmas-battle": { bpm: 112, bars: "CCCCFCCGCCCCFCGC", fixedBpm: true, bells: true },
    };
    let master = null, timer = null, step = 0, nextTime = 0;
    let cur = null, key = null, wanted = null, muted = false, noiseBuf = null;

    function out() {
      const ctx = getCtx();
      if (!master) {
        master = ctx.createGain();
        master.gain.value = muted ? 0 : VOL;
        master.connect(ctx.destination);
      }
      return master;
    }
    function note(freq, t, dur, vol, type) {
      const ctx = getCtx();
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      osc.connect(g);
      g.connect(out());
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
    function kick(t, vol) {
      const ctx = getCtx();
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(150, t);
      osc.frequency.exponentialRampToValueAtTime(45, t + 0.15);
      osc.connect(g);
      g.connect(out());
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.start(t);
      osc.stop(t + 0.22);
    }
    function noiseHit(t, dur, vol, hp) {
      const ctx = getCtx();
      if (!noiseBuf) {
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource();
      const f = ctx.createBiquadFilter();
      const g = ctx.createGain();
      src.buffer = noiseBuf;
      f.type = "highpass";
      f.frequency.value = hp;
      src.connect(f);
      f.connect(g);
      g.connect(out());
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.start(t);
      src.stop(t + dur + 0.02);
    }
    const BAR_CH = {
      C: { root: 48, tri: [60, 64, 67] },
      F: { root: 41, tri: [57, 60, 65] },
      G: { root: 43, tri: [59, 62, 67] },
    };
    function playBars(s, t) {
      const c = BAR_CH[cur.bars[Math.floor(s / 8)]];
      const p = s % 8;
      const beat = 60 / cur.bpm;
      if (p === 0) note(mtof(c.root), t, beat * 1.4, 0.15, "sine");
      if (p === 2 || p === 6) c.tri.forEach((m) => note(mtof(m), t, beat * 0.7, 0.05, "triangle"));
      if (p === 4) note(mtof(c.root + 7), t, beat * 1.2, 0.11, "sine");
      if (cur.bells && p % 2 === 0) noiseHit(t, 0.05, 0.03, 7000);
    }
    const ARP = [0, 1, 2, 1, 0, 1, 2, 2];
    function playStep(s, t) {
            if (cur.bars) return playBars(s, t);
      const bar = Math.floor(s / 8);
      const p = s % 8;
      const beat = 60 / cur.bpm / 2;
      const root = cur.roots[bar];
      const chord = cur.chords[bar];
      if (cur.drums === "full") {
        const hi = p === 3 || p === 6 ? 12 : 0;
        note(mtof(root + hi), t, beat * 0.9, 0.16, cur.bassType);
        if (p === 0 || p === 4) kick(t, 0.35);
        if (p === 2 || p === 6) noiseHit(t, 0.1, 0.12, 1500);
        noiseHit(t, 0.04, 0.035, 7000);
      } else {
        if (p % 2 === 0) note(mtof(root), t, beat * 1.8, 0.13, cur.bassType);
        if (p === 0 && bar % 2 === 0) kick(t, 0.3);
      }
      if (p % cur.leadEvery === 0) {
        const oct = cur.drums === "full" && bar >= 2 ? 24 : 12;
        note(mtof(chord[ARP[p]] + oct), t, beat * 0.8, 0.07, cur.leadType);
      }
    }
    function tick() {
      if (!cur) return;
      const ctx = getCtx();
      while (nextTime < ctx.currentTime + 0.2) {
        playStep(step, nextTime);
        nextTime += 60 / cur.bpm / 2;
             step = (step + 1) % (cur.bars ? cur.bars.length * 8 : STEPS);
      }
    }
    function begin(req) {
      const k = req.name + ":" + (req.bpm || "");
      if (key === k && timer) return;
      clearInterval(timer);
            cur = { ...(TRACKS[(cfg.musicTheme ? cfg.musicTheme + "-" : "") + req.name] || TRACKS[req.name]) };
           if (req.bpm && !cur.fixedBpm) cur.bpm = req.bpm;
      key = k;
      step = 0;
      nextTime = getCtx().currentTime + 0.5; // lets the fight sting play first
      timer = setInterval(tick, 50);
    }
    function tryStart() {
      if (!wanted) return;
      if (getCtx().state !== "running") return;
      begin(wanted);
    }
    function play(name, bpm) {
      wanted = { name, bpm };
      getCtx().resume().then(tryStart).catch(() => {});
    }
    function stop() {
      clearInterval(timer);
      timer = null;
      cur = null;
      key = null;
      wanted = null;
    }

    /* browsers block sound until the first tap: start the waiting track then */
    ["pointerdown", "touchstart", "keydown"].forEach((ev) =>
      document.addEventListener(ev, () => getCtx().resume().then(tryStart).catch(() => {}), { passive: true }),
    );
    document.addEventListener("visibilitychange", () => {
      if (!audioCtx) return;
      document.hidden ? audioCtx.suspend() : audioCtx.resume();
    });

    /* mute button (music only, sound effects stay on) */
    function addMuteButton() {
      if (document.getElementById("musicToggle")) return;
      const mb = document.createElement("button");
      mb.id = "musicToggle";
      mb.textContent = "🎵";
      mb.setAttribute("aria-label", "Music on/off");
      mb.style.cssText =
        "position:fixed;top:calc(16px + env(safe-area-inset-top, 0px));right:16px;z-index:10;font-size:1.1rem;background:#ffd600;border:3px solid #333;border-radius:999px;padding:6px 12px;box-shadow:0 3px 0 #333;cursor:pointer;";
      mb.onclick = () => {
        muted = !muted;
        if (master) master.gain.value = muted ? 0 : VOL;
        mb.textContent = muted ? "🔇" : "🎵";
      };
      document.body.appendChild(mb);
    }

    return { play, stop, addMuteButton };
  })();

  /* ---------------- state ---------------- */
  function resetAll() {
    studied = new Set();
    if (cfg.monsterSets && cfg.monsterSets.length) cfg.monsterPrefix = pick(cfg.monsterSets);
    state = {
      screen: "story",
      round: 0,
      hits: 0,
      hearts: cfg.hearts,
      wrongTotal: 0,
      lastId: null,
      ynHist: [],
      q: null,
      listening: false,
      micMode: SR && !MIC_OFF ? "mic" : "self",
    };
  }

  function render() {
    if (state.screen === "story") return renderStory();
    if (state.screen === "study") return renderStudy();
    if (state.screen === "explain") return renderExplain();
    if (state.screen === "victory") return renderVictory();
  }

  /* ---------------- 1. story / game explanation ---------------- */
  function renderStory() {
    Music.play("story");
    const rs = rounds();
    const lines = cfg.story || [
      "モンスターが あらわれた！",
      "えいごで たたかおう！",
      `${rs.length}つの ラウンドを クリアしよう！`,
    ];
    const ps = lines
      .map((t, i) => {
        const hot = i === lines.length - 1 ? ' class="hot"' : "";
        return `<p${hot} style="animation-delay:${(0.3 + i).toFixed(1)}s">${t}</p>`;
      })
      .join("");
    const noteDelay = (0.3 + lines.length).toFixed(1);
    const btnDelay = (1.3 + lines.length).toFixed(1);
    const overview = rs
      .map((rd, i) => {
        const inf = roundInfo(rd);
        return `<div class="intro-round"><b>ROUND ${i + 1}</b><span>${inf.icon}</span>${inf.short}</div>`;
      })
      .join("");

    app.innerHTML = `
      <div class="story">
        <span class="leaf" style="top:8px;left:6px">🌴</span>
        <span class="leaf" style="top:6px;right:8px;animation-delay:.8s">🌿</span>
        <span class="leaf" style="top:150px;left:-4px;animation-delay:1.4s">🍃</span>
        <span class="leaf" style="top:140px;right:-2px;animation-delay:.4s">🌴</span>

        <div class="story-title">Adventure Island 🌴</div>
        ${monImgTag(1).replace("<img ", '<img class="shadow-monster" ')}
        <div class="story-heroes">${heroImg(HERO_A)}${heroImg(HERO_B)}</div>

        <div class="dialogue">
          ${ps}
          <p class="note" style="animation-delay:${noteDelay}s">${MANNER_NOTE}</p>
        </div>

        <div class="intro-rounds" style="animation-delay:${noteDelay}s">${overview}</div>

        <div class="btn-row" style="animation-delay:${btnDelay}s">
          <button class="btn btn-primary btn-big" id="acceptBtn">
            Let's go!
            <small>いくよ！</small>
          </button>
        </div>
      </div>
    `;
    $("acceptBtn").onclick = () => {
      Music.stop();
      playFightSound();
      state.screen = "study";
      render();
    };
  }

  /* ---------------- 2. study screen (tap every card) ---------------- */
  function renderStudy() {
    const cards = cfg.items
      .map(
        (it) => `
          <div class="vocab-card" data-gem="${esc(it.word)}" data-say="${esc(it.word)}">
            <span class="star">⭐</span>
            <div class="icon-box">${pic(it)}</div>
            <div class="label"><div class="en-word">${esc(it.word)}</div></div>
          </div>`,
      )
      .join("");

    app.innerHTML = `
      <h2 class="section-title">${cfg.heading}</h2>

      <div class="help-bubble">
        ${heroImg(HERO_A)}
        <div class="txt"><span class="en">Help us!</span><br>モンスターを たおす ために、${cfg.topicJp} を おぼえて！</div>
        ${heroImg(HERO_B)}
      </div>

      <p class="jp">
        カードを タップして、おとを きこう。<br>
        ぜんぶ タップすると バトルが はじまるよ！
      </p>
      <div class="gem-counter" id="gemCounter"></div>
      <div class="gem-bar"><div id="gemFill"></div></div>

      <div class="vocab-grid three">${cards}</div>

      <div class="btn-row">
        <button class="btn btn-primary btn-big" id="battleBtn">⚔️ Battle!</button>
      </div>
    `;

    const battleBtn = $("battleBtn");
    const gemEls = [...app.querySelectorAll("[data-gem]")];
    const total = gemEls.length;

    function updateGems() {
      const n = studied.size;
      $("gemCounter").textContent = `💎 ${n} / ${total}`;
      $("gemFill").style.width = total ? `${(n / total) * 100}%` : "100%";
      const ready = n >= total;
      battleBtn.disabled = !ready;
      battleBtn.classList.toggle("btn-big", ready);
      battleBtn.innerHTML = ready
        ? `⚔️ Battle Start!<small>たたかいへ！</small>`
        : `Battle<small>ぜんぶ タップしてね</small>`;
    }
    updateGems();

    gemEls.forEach((el) => {
      const gid = el.dataset.gem;
      if (studied.has(gid)) el.classList.add("got");
      el.addEventListener("click", () => {
        speakText(el.dataset.say);
        if (!studied.has(gid)) {
          studied.add(gid);
          el.classList.add("got");
          playGemSound();
          updateGems();
        }
      });
    });

    battleBtn.onclick = () => {
      if (battleBtn.disabled) return;
      state.wrongTotal = 0;
      state.round = 0;
      state.screen = "explain";
      render();
    };
  }

  /* ---------------- 2b. round explanation (picture demo + spoken Japanese) ---------------- */
  function demoHtml(type) {
    const its = cfg.items.slice(0, 4);
    const a = its[0] || { word: "", key: "" };
    if (type === "yesno")
      return `<div class="demo">
        <div class="demo-tile">${pic(a)}</div>
        <div class="demo-ear">🔊</div>
        <div class="demo-yn">
          <div class="demo-btn yes">Yes! ○<span class="demo-hand">👆</span></div>
          <div class="demo-btn no">No! ✕</div>
        </div>
      </div>`;
          if (type === "memory") {
      const b = its[1] || a;
      return `<div class="demo">
        <div class="demo-tile">${pic(a)}</div>
        <div class="demo-tile">${pic(b)}</div>
        <div class="demo-arrow">➜</div>
        <div class="demo-tile mem-demo-back">❓</div>
        <div class="demo-tile mem-demo-back pick">❓<span class="demo-hand">👆</span></div>
      </div>`;
    }
    if (type === "speak")
      return `<div class="demo">
        <div class="demo-tile big">${pic(a)}</div>
        <div class="demo-col">
          <div class="bubble">${esc(cfg.speakPrompt)}</div>
          <div class="demo-mic">🎤</div>
          <div class="bubble me">${esc(a.word)}!</div>
        </div>
      </div>`;
    return `<div class="demo">
      <div class="demo-ear">🔊</div><div class="demo-arrow">➜</div>
      <div class="demo-grid">
        ${its
          .map((it, i) => `<div class="demo-tile${i === 0 ? " pick" : ""}">${pic(it)}${i === 0 ? '<span class="demo-hand">👆</span>' : ""}</div>`)
          .join("")}
      </div>
    </div>`;
  }

  function renderExplain() {
    const rs = rounds();
    const rd = rs[state.round];
    const info = roundInfo(rd);
    app.innerHTML = `
      <div class="explain">
        <span class="round-tag big">ROUND ${state.round + 1} / ${rs.length}</span>
        <h2 class="section-title">${info.title}</h2>
        ${demoHtml(rd.type)}
        <div class="explain-text">${info.lines.map((l) => `<p>${l}</p>`).join("")}</div>
        <button class="speak-btn big" data-say="${esc(info.say)}" aria-label="Listen">🔊</button>
        ${info.note ? `<p class="teacher-note">${info.note}</p>` : ""}
        <div class="btn-row">
          <button class="btn btn-primary btn-big" id="goBtn">Start!<small>はじめる！</small></button>
        </div>
      </div>
    `;
    app.querySelectorAll(".speak-btn").forEach((b) => {
      b.onclick = () => speakText(b.dataset.say, "ja-JP", 0.9);
    });
    setTimeout(() => {
      if (state.screen === "explain") speakText(info.say, "ja-JP", 0.9);
    }, 400);
    $("goBtn").onclick = () => {
      window.speechSynthesis && window.speechSynthesis.cancel();
      startRound(state.round);
    };
  }

  /* ---------------- 3. battle ---------------- */
  function startRound(r) {
    state.screen = "battle";
    state.round = r;
    state.hits = 0;
    state.hearts = cfg.hearts;
    state.lastId = null;
    state.ynHist = [];
    state.q = null;
    state.listening = false;
    Music.play("battle", MUSIC_BPM[r] || 150);
    renderBattle();
    playFightSound();
    nextQuestion();
  }

  function heartsHtml() {
    let h = "";
    for (let i = 0; i < cfg.hearts; i++) {
      h += `<span class="heart ${i < state.hearts ? "" : "lost"}">${i < state.hearts ? "❤️" : "🖤"}</span>`;
    }
    return h;
  }

  function renderBattle() {
    const rs = rounds();
    app.innerHTML = `
      <div class="hud">
        <span class="round-tag">ROUND ${state.round + 1} / ${rs.length} ${roundInfo(rs[state.round]).icon}</span>
        <span class="hearts" id="hearts">${heartsHtml()}</span>
      </div>

      <div class="arena" id="arena">
        <span class="deco" style="top:50px;left:6px">🌴</span>
        <span class="deco" style="top:50px;right:6px">🌴</span>
        <div class="boss-name" id="bossName">👹 ${bossNameOf(state.round + 1)}</div>
        <div class="hp-wrap">
          <span class="hp-label">HP</span>
          <div class="hp-bar" style="--seg:${100 / cfg.hitsPerRound}%"><div class="hp-fill" id="hpFill"></div></div>
        </div>
        <div class="hit-count" id="hitCount"></div>

        <div class="mon-stage">
          <div class="mon-bob">
            <div class="mon-act" id="monAct">${monImgTag(state.round + 1, "monImg")}</div>
          </div>
          <div class="burst" id="burst"></div>
        </div>

        <div class="heroes" id="heroes">${heroImg(HERO_A)}${heroImg(HERO_B)}</div>
        <div class="red-flash" id="redFlash"></div>
        <div class="banner" id="banner">ROUND ${state.round + 1}<br>FIGHT!</div>
      </div>

      <div id="qPanel"></div>
    `;
    updateHud();
    setTimeout(() => $("banner")?.remove(), 1650);
  }

  function updateHud() {
    const pct = ((cfg.hitsPerRound - state.hits) / cfg.hitsPerRound) * 100;
    const fill = $("hpFill");
    if (fill) {
      fill.style.width = pct + "%";
      fill.className = "hp-fill" + (pct <= 25 ? " low" : pct <= 60 ? " mid" : "");
    }
    const hc = $("hitCount");
    if (hc) hc.textContent = `⚔️ ${state.hits} / ${cfg.hitsPerRound}`;
    const hearts = $("hearts");
    if (hearts) hearts.innerHTML = heartsHtml();
    const img = $("monImg");
    if (img) {
      const k = state.hits;
      img.style.filter = `saturate(${1 - k * 0.07}) brightness(${1 - k * 0.035}) drop-shadow(0 6px 4px rgba(0,0,0,.35))`;
    }
  }

  /* ---- questions ---- */
  function makeQuestion(rd) {
    const items = cfg.items;
    const cand = items.filter((x) => x.word !== state.lastId);
    const item = pick(cand.length ? cand : items);
    state.lastId = item.word;
    const others = items.filter((x) => x !== item);

    if (rd.type === "listen") {
      const n = Math.min(cfg.optionCount, items.length);
      return { type: "listen", item, opts: shuffle([item, ...sample(others, n - 1)]) };
    }
    if (rd.type === "yesno") {
      let isYes = Math.random() < 0.5;
      const h = state.ynHist;
      if (h.length >= 2 && h[h.length - 1] === h[h.length - 2]) isYes = !h[h.length - 1]; /* no 3 in a row */
      h.push(isYes);
      return { type: "yesno", item, isYes, asked: isYes || !others.length ? item : pick(others) };
    }
        if (rd.type === "memory") {
      const other = pick(others.length ? others : items);
      return { type: "memory", item, other, cards: shuffle([item, other]) };
    }
    return { type: "speak", item, prompt: rd.prompt || cfg.speakPrompt };
  }

  function speakAreaHtml() {
    if (state.micMode === "mic")
      return `<button class="mic-btn" id="micBtn"><span class="mic-ico">🎤</span><small>おして はなそう！</small></button>
              <div class="heard" id="heard"></div>`;
    return `<p class="question-jp">えいごで いってから、ボタンを おしてね！</p>
            <button class="btn say-btn" id="saidBtn">いえた！ ✔</button>`;
  }

  function questionHtml(q) {
    if (q.type === "memory")
      return `
        <p class="question-jp spaced" id="memMsg">👀 カードを よく みてね！</p>
        <div class="mem-timer" id="memTimer"></div>
        <div class="mem-row">
          ${q.cards
            .map(
              (c, i) =>
                `<div class="mem-card" data-i="${i}"><div class="mem-inner"><div class="mem-face mem-front">${pic(c)}</div><div class="mem-face mem-back">❓</div></div></div>`,
            )
            .join("")}
        </div>
        <div id="memBox"></div>`;
    if (q.type === "listen")
      return `
        <p class="question-jp spaced">おとを きいて、えを タップ！</p>
        <button class="speak-btn big" data-say="${esc(q.item.word)}" aria-label="Listen">🔊</button>
        <div class="k-opts">
          ${q.opts
            .map(
              (o) =>
                `<button class="opt-btn pic k-pic" data-correct="${o === q.item}">${pic(o)}<span class="sr">${esc(o.word)}</span></button>`,
            )
            .join("")}
        </div>`;
    if (q.type === "yesno")
      return `
        <div class="quiz-icon k-quiz">${pic(q.item)}</div>
        <p class="question-jp">えと おとは おなじ？</p>
        <button class="speak-btn big" data-say="${esc(q.asked.word)}" aria-label="Listen">🔊</button>
        <div class="k-yn">
          <button class="opt-btn yn yes" data-correct="${q.isYes}">Yes!<span>○</span></button>
          <button class="opt-btn yn no" data-correct="${!q.isYes}">No!<span>✕</span></button>
        </div>`;
    return `
      <div class="quiz-icon k-quiz">${pic(q.item)}</div>
      <p class="question-en">${esc(q.prompt)} <button class="speak-btn" data-say="${esc(q.prompt)}" aria-label="Listen">🔊</button></p>
      <div id="speakArea">${speakAreaHtml()}</div>`;
  }

  function setFb(text, cls) {
    const fb = $("feedback");
    if (!fb) return;
    fb.textContent = text;
    fb.className = "feedback" + (cls ? " " + cls : "");
  }

  function nextQuestion() {
    const rd = rounds()[state.round];
    const q = makeQuestion(rd);
    q.tries = 0;
    q.nones = 0;
    q.done = false;
    q.ready = false;
    state.q = q;
    state.listening = false;
    const panel = $("qPanel");
    panel.innerHTML = questionHtml(q) + `<div class="feedback" id="feedback"></div>`;
    panel.querySelectorAll(".speak-btn").forEach((b) => {
      b.onclick = () => speakText(b.dataset.say);
    });
    if (q.type === "memory") return startMemory(q);
    if (q.type === "speak") wireSpeak(q);
    else panel.querySelectorAll(".opt-btn").forEach((b) => (b.onclick = () => onAnswer(b, q)));
    const auto = q.type === "listen" ? q.item.word : q.type === "yesno" ? q.asked.word : q.prompt;
    setTimeout(() => {
      if (state.q === q) speakText(auto);
    }, 300);
  }

  /* ---- memory round: look 4 seconds, cards flip, hear a word, pick the card ---- */
  function startMemory(q) {
    const cards = [...document.querySelectorAll(".mem-card")];
    const timerEl = $("memTimer");
    const msg = $("memMsg");
    let left = 4;
    const tick = () => {
      if (state.q !== q) return;
      if (left > 0) {
        timerEl.textContent = "⏳ " + left;
        left--;
        setTimeout(tick, 1000);
        return;
      }
      timerEl.textContent = "";
      cards.forEach((c) => c.classList.add("hidden"));
      setTimeout(() => {
        if (state.q !== q) return;
        msg.textContent = "おとを きいて、おなじ カードを タップ！";
        $("memBox").innerHTML = `<button class="speak-btn big" id="memSay" aria-label="Listen">🔊</button>`;
        $("memSay").onclick = () => speakText(q.item.word);
        cards.forEach((c) => (c.onclick = () => onMemPick(c, q)));
        q.ready = true;
        speakText(q.item.word);
      }, 700);
    };
    setTimeout(tick, 400);
  }

  function onMemPick(card, q) {
    if (q.done || !q.ready || state.q !== q) return;
    q.done = true;
    const cards = [...document.querySelectorAll(".mem-card")];
    cards.forEach((c) => (c.onclick = null));
    const chosen = q.cards[Number(card.dataset.i)];

    if (chosen === q.item) {
      card.classList.remove("hidden");
      card.classList.add("correct");
      return hit();
    }

    /* wrong card: it flips over to show the first (strongest) monster, which attacks */
    card.querySelector(".mem-front").innerHTML = monImgTag(1);
    card.classList.remove("hidden");
    card.classList.add("wrong");
    if (miss()) return;
    setFb("ざんねん…！", "bad");
    setTimeout(() => {
      if (state.q !== q) return;
      const right = cards.find((c) => q.cards[Number(c.dataset.i)] === q.item);
      if (right) {
        right.classList.remove("hidden");
        right.classList.add("correct");
      }
      speakText(q.item.word);
      $("memBox").innerHTML = `<div class="btn-row" style="margin-top:6px;"><button class="btn btn-primary btn-big" id="memNext">つぎへ ▶</button></div>`;
      $("memNext").onclick = () => nextQuestion();
    }, 900);
  }
  /* picture buttons + Yes / No */
  function onAnswer(btn, q) {
    if (q.done) return;
    q.done = true;
    const panel = $("qPanel");
    const btns = [...panel.querySelectorAll(".opt-btn")];
    const correctBtn = btns.find((b) => b.dataset.correct === "true");
    const isCorrect = btn.dataset.correct === "true";
    btns.forEach((b) => {
      b.disabled = true;
      b.onclick = null;
    });
    correctBtn.classList.add("correct");

    if (isCorrect) return hit();
    btn.classList.add("wrong");
    if (miss()) return;
    setFb("ざんねん…！ ひかる ボタンを タップ！", "bad");
    speakText(q.type === "yesno" ? `This is ${q.item.word}.` : q.item.word);
    correctBtn.disabled = false;
    correctBtn.classList.add("tap-me");
    correctBtn.onclick = () => nextQuestion();
  }

  /* speaking round */
  function wireSpeak(q) {
    const mb = $("micBtn");
    if (mb) mb.onclick = () => onMic(q);
    const sb = $("saidBtn");
    if (sb) sb.onclick = () => onSaid(q);
  }

  function useSelfCheck(q, msg) {
    state.micMode = "self";
    $("speakArea").innerHTML = speakAreaHtml();
    wireSpeak(q);
    setFb(msg, "");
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
      return setFb("きこえなかったよ。もういちど！", "");
    }

    const heard = $("heard");
    if (heard) heard.textContent = `“${res.alts[0]}”`;
    if (heardMatches(res.alts, q.item)) {
      q.done = true;
      return hit();
    }
    q.tries++;
    if (q.tries < 2) {
      setFb("おしい！ もういちど！", "bad");
      speakText(q.item.word);
      return;
    }
    q.done = true;
    if (miss()) return;
    setFb("ざんねん…！", "bad");
    $("speakArea").innerHTML = `
      <div class="word-big">${esc(q.item.word)}</div>
      <div class="btn-row" style="margin-top:6px;"><button class="btn btn-primary btn-big" id="nextBtn">つぎへ ▶</button></div>`;
    speakText(q.item.word);
    $("nextBtn").onclick = () => nextQuestion();
  }

  function onSaid(q) {
    if (q.done) return;
    q.done = true;
    speakText(q.item.word);
    hit();
  }

  /* ---- hit / miss ---- */
  function hit() {
    state.hits++;
    playHitSound();
    setFb(pick(PRAISE), "good");
    hitMonster();
    updateHud();
    setTimeout(() => {
      if (state.hits >= cfg.hitsPerRound) roundWon();
      else nextQuestion();
    }, 1100);
  }

  /* returns true when the game is over (no hearts left) */
  function miss() {
    state.wrongTotal++;
    state.hearts--;
    playRoarSound();
    monsterAttack();
    updateHud();
    if (state.hearts <= 0) {
      setFb("Oh no!", "bad");
      setTimeout(showGameOver, 1200);
      return true;
    }
    return false;
  }

  /* ---- effects ---- */
  function hitMonster() {
    const burst = $("burst");
    restartAnim($("monAct"), "hit");
    if (burst) {
      burst.textContent = pick(HIT_WORDS);
      restartAnim(burst, "go");
    }
    restartAnim($("heroes"), "cheer");
  }

  function monsterAttack() {
    restartAnim($("monAct"), "lunge");
    restartAnim($("arena"), "shake");
    restartAnim($("redFlash"), "go");
    restartAnim($("heroes"), "hurt");
    const hearts = $("hearts");
    if (hearts) {
      const el = hearts.children[state.hearts]; // the heart that just broke
      if (el) restartAnim(el, "pop");
    }
  }

  function swapMonster(n) {
    const act = $("monAct");
    act.innerHTML = monImgTag(n, "monImg");
    const bn = $("bossName");
    if (bn) bn.textContent = "👹 " + bossNameOf(n);
    restartAnim(act, "popin");
  }

  /* ---- round / game flow ---- */
  function roundWon() {
    Music.stop();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    const panel = $("qPanel");
    const isFinal = state.round >= rounds().length - 1;
    state.q = null;

    if (!isFinal) {
      playRoundClearSound();
      swapMonster(state.round + 2);
      panel.innerHTML = `
        <div class="result-panel">
          <div class="big">ROUND ${state.round + 1} CLEAR! ⭐</div>
          <p class="jp center-text" style="margin-bottom:8px;">
            モンスターが よわく なってきた！<br>
            つぎも がんばろう！
          </p>
          <div class="btn-row" style="margin-top:6px;">
            <button class="btn btn-primary btn-big" id="nextRoundBtn">
              Round ${state.round + 2}!<small>つぎへ！</small>
            </button>
          </div>
        </div>`;
      $("nextRoundBtn").onclick = () => {
        state.round += 1;
        state.screen = "explain";
        render();
      };
    } else {
      playWinFanfare();
      swapMonster(rounds().length + 1);
      $("hitCount").textContent = "💥 K.O.!";
      launchConfetti(30);
      panel.innerHTML = `
        <div class="result-panel">
          <div class="big">YOU WIN! 🎉</div>
          <p class="jp center-text" style="margin-bottom:8px;">モンスターを やっつけた！ やったね！</p>
          <div class="btn-row" style="margin-top:6px;">
            <button class="btn btn-primary btn-big" id="winBtn">Next</button>
          </div>
        </div>`;
      $("winBtn").onclick = () => {
        state.screen = "victory";
        render();
      };
    }
  }

  function showGameOver() {
    Music.stop();
    playGameOverSound();
    state.q = null;
    const panel = $("qPanel");
    panel.innerHTML = `
      <div class="result-panel">
        <div class="big">Oh no! 😵</div>
        <p class="jp center-text" style="margin-bottom:8px;">
          ハートが なくなったよ。<br>
          だいじょうぶ！ もういちど やってみよう！
        </p>
        <div class="btn-row" style="margin-top:6px;">
          <button class="btn btn-primary btn-big" id="retryRoundBtn">Try Again!</button>
        </div>
      </div>`;
    $("retryRoundBtn").onclick = () => startRound(state.round);
  }

  /* ---------------- 4. victory ---------------- */
  function launchConfetti(n) {
    document.querySelector(".confetti")?.remove();
    const box = document.createElement("div");
    box.className = "confetti";
    const bits = ["🎉", "⭐", "🌟", "✨", "🎊", "🍀"];
    for (let i = 0; i < n; i++) {
      const s = document.createElement("span");
      s.textContent = pick(bits);
      s.style.left = Math.random() * 100 + "%";
      s.style.animationDuration = 2.5 + Math.random() * 2.5 + "s";
      s.style.animationDelay = Math.random() * 1.5 + "s";
      s.style.fontSize = 1.2 + Math.random() * 1.2 + "rem";
      box.appendChild(s);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 7000);
  }

  function renderVictory() {
    const w = state.wrongTotal;
    const starCount = w <= 2 ? 3 : w <= 5 ? 2 : 1;
    const stars = [0, 1, 2].map((i) => `<span>${i < starCount ? "⭐" : "☆"}</span>`).join("");

    app.innerHTML = `
      <div class="victory-title">VICTORY!</div>
      <img class="victory-mon" src="${monSrc(rounds().length + 1)}" alt="" onerror="this.style.display='none'" />
      <div class="stars">${stars}</div>
      <div class="result-row">
        <img src="${cfg.imgPath}${HERO_A}.png" class="result-icon" alt="" onerror="this.style.display='none'" />
        <div class="en" style="font-size:1.3rem;text-align:center;">Thank you!</div>
        <img src="${cfg.imgPath}${HERO_B}.png" class="result-icon" alt="" style="animation-delay:.25s" onerror="this.style.display='none'" />
      </div>
      <p class="result-msg">
        ケビンと サミは モンスターに かったよ。<br>
        ありがとう！ あなたは ゆうしゃ です！<br>
        <span class="en">まちがい： ${w} かい</span>
      </p>
      <div class="btn-row">
        <button class="btn btn-primary" id="againBtn">もういちど たたかう</button>
      </div>
    `;
    launchConfetti(40);
    $("againBtn").onclick = () => {
      resetAll();
      state.screen = "study";
      render();
    };
  }

  /* ---------------- public: start the game ---------------- */
  function start(userCfg) {
    cfg = { ...DEFAULTS, ...userCfg };
    app = $("app");
    Music.addMuteButton();
    resetAll();
    render();
  }

  return { start };
})();