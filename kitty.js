// Kitty: animierte Birma in ihrem Zimmer. Eigenes DOM-Element, das bei jedem Rendern in den Platzhalter #kitty-slot gehängt wird.
const Kitty = (() => {
  const N = [8, 8, 8, 8, 8, 8, 8, 8, 8, 2]; // Zeilen im Atlas: blinzeln, Schwanz, gestreichelt, Sprung, strecken, gähnen, putzen, schlafen, laufen, Fenster
  const CW = 192, CH = 184, SW = 704, SH = 300;
  const BASE = { Morgen: 0, Mittag: 0, Abend: 9, Nacht: 7 };
  const HOME = { Morgen: [250, 288, .55], Mittag: [520, 152, .55], Abend: [352, 290, .55], Nacht: [155, 282, .55] };
  const FLOOR = 288, FS = .55;
  const SAY = {
    Morgen: ["Guten Morgen! *streck* Was steht heute an?", "Na, ausgeschlafen? Ich schon. Fast.", "Kaffee für dich, Frühstück für mich?", "Neuer Tag, neue Blüten am Kirschzweig!", "Ich hab schon mal die Sonne für dich angemacht.", "Erst mal in Ruhe ankommen. Ich warte hier.", "Was ist heute dein wichtigstes Ding?", "Ein Glas Wasser zum Start wäre schlau. Sag ich nur."],
    Mittag: ["Ich hab den besten Platz. Wie läuft dein Tag?", "Halbzeit! Du machst das gut.", "Vergiss nicht, was zu trinken. Ich trink auch gleich.", "Kurze Pause? Ich mach das ständig, empfehl ich.", "Ich bewach hier oben die Wohnung.", "Schon was gegessen? Trag's mir ein, dann rechne ich.", "Ein bisschen Bewegung wär jetzt nett. Ich lauf auch mit.", "Du bist fleißiger als ich. Ist aber auch nicht schwer."],
    Abend: ["Schau mal, wie schön der Himmel ist.", "Feierabend! Was war heute dein schönster Moment?", "Ich hab den ganzen Tag gewartet. Jetzt bist du da.", "Was du heute nicht geschafft hast, darf bis morgen warten.", "Zeit für die Lieblingsdecke.", "Noch ein Glas Wasser, dann ist der Ring voll?", "Du warst heute toll. Ehrlich."],
    Nacht: ["Zzz... schlaf gut, Lena.", "*schnarch* ...noch fünf Minuten.", "Zzz... ich träum von Thunfisch.", "Psst. Morgen ist auch noch ein Tag. Zzz."],
    task: ["Yay! Eins weniger.", "Abgehakt! Eine Blüte mehr am Zweig.", "Zack, erledigt. Respekt!", "Das war's schon? Du bist schnell.", "Ich bin stolz auf dich. Mehr als auf meinen Kratzbaum.", "Weiter so, du hast einen Lauf!", "Noch eins und ich mach ein Freudentänzchen.", "Erledigt ist das schönste Wort."],
    water: ["Prost! *schlabber*", "Wasser! Ich nehm auch einen Schluck.", "Gut so, dein Ring wird voller.", "Hydriert wie eine Katze am Napf.", "Noch ein paar Gläser, dann hast du's geschafft."],
    food: ["Lecker! Was gab's? Bleibt was für mich übrig?", "Eingetragen. Du hast noch Luft für heute.", "Mmmh, das riecht man bis hier.", "Gut gegessen ist halb gewonnen."],
    event: ["Hab ich mir gemerkt!", "Steht im Kalender. Ich erinner dich.", "Notiert. Ich pass auf, dass du's nicht vergisst.", "Termin gespeichert. Ich bin quasi deine Sekretärin."],
    done: ["ALLES geschafft?! Ich bin so stolz.", "Alles erledigt. Jetzt wird gefaulenzt, Befehl von mir.", "Volle Punktzahl! Ich roll mich vor Freude ein.", "Was für ein Tag. Füße hoch, Lena!"],
    run: ["Laufband! Ich renn im Kopf mit.", "Sport gemacht? Du bist eine Maschine.", "Schritt für Schritt. Ich bin beeindruckt."],
    pet: ["Prrrrr... genau da!", "Mehr! *schnurr*", "Ich hab dich lieb, Lena.", "*köpfchen geb*", "Hinterm Ohr, bitte. Ja, genau.", "*tretel tretel*", "Nicht aufhören. Das ist ein Befehl.", "Prrr. Bester Mensch."],
    period: ["Heute zählt nur, was geht. Ich bin bei dir.", "Wärmflasche und Decke? Ich leg mich dazu.", "Mach langsam heute. Das ist völlig okay."],
    darts: ["Lust auf eine Runde Darts mit Pascal?", "Pfeile werfen? Ich fang die, die daneben gehen."],
    dartsYes: ["Yay! Darts steht im Kalender.", "Darts ist eingetragen. Viel Glück!"],
  };
  const NS = "http://www.w3.org/2000/svg";
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let root, svg, room, shadow, breath, flip, sprite, fx, bubble, clock, petBtn;
  let celebUntil = 0, vw = 420, time = null, act = null, timeOverride = null, sleepy = false, happy = false;
  const st = { row: 0, f: 0, x: 250, y: 288, sc: .55, dir: 1, pet: 0 };
  let once = false, n = 0, move = null, queue = [], msg = null, msgUntil = 0, idle = Math.floor(Math.random() * 8), seed = Math.floor(Math.random() * 97), petTimer;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (k, i) => { const a = SAY[k] || SAY[act]; return a[(i + seed) % a.length]; };
  // Sonnenauf- und -untergang für Ilsfeld (49,05° N, 9,25° O), in Minuten Berliner Zeit
  function sun(date) {
    const rad = Math.PI / 180, lat = 49.05, lon = 9.25;
    const start = Date.UTC(date.getUTCFullYear(), 0, 0), doy = Math.floor((date - start) / 864e5);
    const g = 2 * Math.PI / 365 * (doy - 1);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const ha = Math.acos(Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl)) / rad;
    const off = -new Date(date.toLocaleString("en-US", { timeZone: "UTC" })).getTime() + new Date(date.toLocaleString("en-US", { timeZone: "Europe/Berlin" })).getTime();
    const tz = Math.round(off / 6e4);
    return { rise: 720 - 4 * (lon + ha) - eq + tz, set: 720 - 4 * (lon - ha) - eq + tz };
  }
  // Kitty geht erst um 22 Uhr schlafen; vorher ist sie im dunklen Zimmer noch wach wie abends
  function actOf(room) { if (room !== "Nacht") return room; const h = parseInt(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false }).format(new Date()), 10) % 24; return h >= 22 || h < 5 ? "Nacht" : "Abend"; }
  // Morgen: ab 30 Min vor Sonnenaufgang für 3 Std · Abend: 1 Std vor bis 1 Std nach Sonnenuntergang · danach Nacht
  function tod() {
    if (timeOverride) return timeOverride;
    const now = new Date(), [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hour12: false }).format(now).split(":").map((x) => parseInt(x, 10));
    const t = (h % 24) * 60 + m, s = sun(now);
    if (t >= s.rise - 30 && t < s.rise + 150) return "Morgen";
    if (t >= s.rise + 150 && t < s.set - 60) return "Mittag";
    if (t >= s.set - 60 && t < s.set + 60) return "Abend";
    return "Nacht";
  }
  const base = () => BASE[act];
  const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };

  function build() {
    root = document.createElement("div");
    root.className = "kitty";
    svg = mk("svg", { role: "img", "aria-label": "Kitty, eine weiße Heilige Birma, in ihrem Zimmer" }, root);
    room = mk("image", { x: 0, y: 0, width: SW, height: SH, preserveAspectRatio: "xMidYMid slice" }, svg);
    shadow = mk("ellipse", { ry: 5, fill: "#000", opacity: ".22" }, svg);
    breath = mk("g", {}, svg); flip = mk("g", {}, breath);
    sprite = mk("svg", { overflow: "hidden" }, flip);
    mk("image", { href: "assets/kitty.webp", width: CW * 8, height: CH * 10 }, sprite);
    fx = mk("g", {}, svg);
    bubble = document.createElement("div"); bubble.className = "kbubble"; bubble.setAttribute("aria-live", "polite"); root.appendChild(bubble);
    clock = document.createElement("div"); clock.className = "kclock"; root.appendChild(clock);
    petBtn = document.createElement("button"); petBtn.className = "kpet"; petBtn.setAttribute("aria-label", "Kitty streicheln"); root.appendChild(petBtn);
    petBtn.addEventListener("click", (e) => { e.stopPropagation(); pet(); });
  }
  function home() { const h = HOME[act]; move = null; queue = []; Object.assign(st, { x: h[0], y: h[1], sc: h[2], dir: 1, row: base(), f: 0 }); once = false; if (act === "Morgen") play(4); }
  function play(row) { once = true; st.row = row; st.f = 0; }

  function draw() {
    if (!root) return;
    const hx = HOME[act][0], full = vw >= SW;
    const vx = Math.max(0, Math.min(SW - vw, (full ? hx : st.x) - vw / 2));
    svg.setAttribute("viewBox", `${vx} 0 ${vw} ${SH}`);
    root.style.aspectRatio = `${vw} / ${SH}`;
    room.setAttribute("href", `assets/room-${time.toLowerCase()}.webp`);
    const { x: cx, y: cy, sc, row } = st, fr = Math.min(st.f, N[row] - 1);
    shadow.setAttribute("cx", cx + (row === 7 ? 8 : 0)); shadow.setAttribute("cy", cy - 2); shadow.setAttribute("rx", (row === 7 || row === 3 || row === 4 ? 80 : 62) * sc);
    breath.setAttribute("class", row === 0 || row === 9 ? "kb" : row === 7 ? "kbs" : ""); breath.style.transformOrigin = `${cx}px ${cy}px`;
    flip.setAttribute("transform", st.dir < 0 ? `translate(${2 * cx} 0) scale(-1 1)` : "");
    Object.entries({ x: cx - 92 * sc, y: cy - 181 * sc, width: CW * sc, height: CH * sc, viewBox: `${fr * CW} ${row * CH} ${CW} ${CH}` }).forEach(([k, v]) => sprite.setAttribute(k, v));
    // Herzen und Zzz
    const want = st.pet > 0 && row !== 7 ? "pet" : row === 7 ? "sleep" : "";
    if (fx.dataset.kind !== want) {
      fx.dataset.kind = want; fx.innerHTML = "";
      if (want === "pet") fx.innerHTML = '<g fill="#F4B6C6"><path class="h1" d="M-20 0 c-4 -6 -12 -2 -8 4 l8 7 l8 -7 c4 -6 -4 -10 -8 -4z"/><path class="h2" d="M24 -8 c-3 -5 -10 -2 -7 3 l7 6 l7 -6 c3 -5 -4 -8 -7 -3z"/></g>';
      if (want === "sleep") fx.innerHTML = '<text class="k-z" font-family="Manrope" font-size="16" font-weight="800" fill="#F4B6C6">z</text><text class="k-z2" x="14" y="-12" font-family="Manrope" font-size="12" font-weight="800" fill="#F4B6C6">z</text>';
    }
    fx.setAttribute("transform", `translate(${cx + (row === 7 ? 20 : 0)} ${cy - (row === 7 ? 95 : 185) * sc})`);
    // Sprechblase
    const txt = st.pet > 0 && row !== 7 ? pick("pet", st.pet) : (msg && Date.now() < msgUntil ? msg : (happy && act !== "Nacht" ? pick("done", idle) : sleepy && act !== "Nacht" ? pick("period", idle) : pick(act, idle)));
    if (bubble.textContent !== txt) bubble.textContent = txt;
    const rel = (cx - vx) / vw;
    bubble.style.left = rel > .5 ? "auto" : ((cx - vx + 70 * sc + 8) / vw * 100) + "%";
    bubble.style.right = rel > .5 ? ((vw - (cx - vx - 70 * sc - 8)) / vw * 100) + "%" : "auto";
    bubble.style.top = Math.max(4, (cy - 175 * sc) / SH * 100) + "%";
    bubble.style.maxWidth = full ? "210px" : "44%";
    bubble.style.borderRadius = rel > .5 ? "16px 16px 4px 16px" : "16px 16px 16px 4px";
    Object.assign(petBtn.style, { left: ((cx - vx - 75 * sc) / vw * 100) + "%", top: ((cy - 182 * sc) / SH * 100) + "%", width: (150 * sc / vw * 100) + "%", height: (182 * sc / SH * 100) + "%" });
    clock.textContent = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date());
  }

  function wander() {
    if (st.y < 200) { queue.push({ type: "jump", x: 445, y: FLOOR, sc: FS }); queue.push({ type: "walk", tx: rnd(200, 430) }); }
    else if (act === "Mittag" && Math.random() < .5) { queue.push({ type: "walk", tx: 445 }); queue.push({ type: "jump", x: 520, y: 152, sc: .55 }); }
    else { let tx = rnd(200, 440); if (Math.abs(tx - st.x) < 60) tx = st.x > 320 ? tx - 130 : tx + 130; queue.push({ type: "walk", tx: Math.max(200, Math.min(440, tx)) }); }
  }
  function runMove() {
    if (!move) { move = queue.shift(); if (!move) return; move.k = 0; move.from = [st.x, st.y, st.sc]; }
    const m = move;
    if (m.type === "walk") {
      const d = m.tx - st.x, dir = d < 0 ? -1 : 1;
      if (Math.abs(d) < 3) { move = null; st.row = 0; st.f = 0; return; }
      st.f = st.row === 8 ? (st.f + 1) % 8 : 0; st.row = 8; st.x += dir * Math.min(3.2, Math.abs(d)); st.dir = dir; return;
    }
    m.k++; const t = Math.min(1, m.k / 16), [fx0, fy0, fs0] = m.from;
    Object.assign(st, { row: 3, f: Math.min(7, Math.floor(t * 8)), x: fx0 + (m.x - fx0) * t, y: fy0 + (m.y - fy0) * t - Math.sin(Math.PI * t) * 40, sc: fs0 + (m.sc - fs0) * t, dir: m.x < fx0 ? -1 : 1 });
    if (t >= 1) { move = null; Object.assign(st, { row: 0, f: 0, x: m.x, y: m.y, sc: m.sc }); }
  }
  function step() {
    n++;
    const t = tod(), a = actOf(t); if (t !== time || a !== act) { time = t; act = a; home(); }
    if (n % 200 === 0) idle++;
    const b = base();
    if ((move || queue.length) && st.pet === 0) { runMove(); return draw(); }
    if (st.pet > 0 && b !== 7) { if (st.row !== 2) { once = false; st.row = 2; st.f = 0; } else if (n % 2 === 0) st.f = (st.f + 1) % 8; return draw(); }
    if (st.row === 2 && st.pet === 0) { st.row = b; st.f = 0; return draw(); }
    if ((st.row === 0 || st.row === 9) && !once) {
      if (st.row === 9 && n % 14 === 0) st.f = (st.f + 1) % 2;
      if (b === 0 && st.pet === 0 && n % 70 === 0 && Math.random() < .5) wander();
      else if (n % 34 === 0 && st.row === 0 && Math.random() < .7) play([0, 0, 1, 1, 6, 5][Math.floor(Math.random() * 6)]);
      return draw();
    }
    if (n % (st.row === 7 ? 6 : 1)) return;
    st.f++;
    if (st.f >= N[st.row]) { if (once) { once = false; st.row = b; } st.f = 0; }
    draw();
  }
  function pet() { clearTimeout(petTimer); st.pet++; petTimer = setTimeout(() => { st.pet = 0; draw(); }, 2600); draw(); }

  return {
    mount(slot, w) { if (!root) { build(); time = tod(); act = actOf(time); home(); if (!reduce) setInterval(step, 110); } vw = w || 420; slot.appendChild(root); draw(); },
    // Kitty reagiert auf etwas, das Lena gemacht hat
    say(kind, text) {
      if (kind === "done" && !text) return this.celebrate();
      if (Date.now() < celebUntil) return;
      msg = text || pick(kind, Math.floor(Math.random() * 99)); msgUntil = Date.now() + 5000;
      if (act !== "Nacht" && !move) play(st.y < 200 ? 2 : act === "Abend" ? 1 : 3);
      draw();
    },
    setSleepy(v) { sleepy = !!v; },
    // Alle Tagesziele geschafft: Kitty freut sich (einmal mit Sprung, danach fröhliche Sprüche)
    setHappy(v) { const was = happy; happy = !!v; if (happy && !was) this.celebrate(); },
    // Freudensprung: auch abends, unterbricht Laufen; auf dem Kratzbaum nur Schwanzwedeln
    celebrate() {
      if (Date.now() < celebUntil) return; celebUntil = Date.now() + 3000;
      msg = pick("done", Math.floor(Math.random() * 99)); msgUntil = Date.now() + 6000;
      if (act === "Nacht") return draw();
      move = null; queue = [];
      if (st.y >= 200) { play(3); setTimeout(() => { if (!move) play(3); }, 1300); } else play(1);
      draw();
    },
    setTime(t) { timeOverride = t; },
  };
})();
