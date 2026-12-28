"use strict";
/* Ton: Schlachtgeräusche und Menümusik, komplett berechnet, ohne Audiodateien.
   Jedes Geräusch (SOUNDS) wird beim Laden einmal in einen Puffer gerechnet und später nur noch abgespielt.
   Die Menümusik (bar) entsteht Takt für Takt live. Beides läuft durch denselben Hall und Begrenzer.
   Leitlinie: tief, schwer, metallisch, viel Hall. Keine hellen Pieptöne. */
const createSound = (() => {
  const RATE = 44100, rnd = (a, b) => a + Math.random() * (b - a), hz = m => 440 * 2 ** ((m - 69) / 12);   // m: MIDI-Note, 50 = d
  const DRIVE = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 3) / Math.tanh(3));
  let hiss = null;
  function noiseBuffer() {
    if (!hiss) { hiss = new AudioBuffer({ length: RATE * 3, sampleRate: RATE }); const d = hiss.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    return hiss;
  }
  // Nachhall einer großen Halle: Rauschen, das ausklingt und dabei dumpfer wird
  function hall(rate, len = 3.4) {       // rate: muss der Ausgabe entsprechen, sonst lehnt der Browser den Hall ab
    const b = new AudioBuffer({ length: Math.ceil(rate * len), sampleRate: rate, numberOfChannels: 2 });
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let low = 0;
      for (let i = 0; i < d.length; i++) { const t = i / d.length; low += (Math.random() * 2 - 1 - low) * (0.5 * (1 - t) ** 2 + 0.04); d[i] = low * (1 - t) ** 3 * Math.min(1, i / 700); }
    }
    return b;
  }

  /* ============================ Instrumente ============================
     c: AudioContext oder OfflineAudioContext, out: Ziel. Zeiten in Sekunden, Tonhöhen in Hertz (Bläser und Chor: MIDI-Noten) */
  function instruments(c, dest) {
    const node = (kind, set, to) => { const n = c["create" + kind](); for (const k in set) { if (n[k] instanceof AudioParam) n[k].value = set[k]; else n[k] = set[k]; } n.connect(to); return n; };
    // Klangregelung: weniger Tiefbass, mehr Mitten, damit auch Laptop-Lautsprecher Druck machen
    const out = node("BiquadFilter", { type: "highpass", frequency: 36 }, node("BiquadFilter", { type: "lowshelf", frequency: 130, gain: -9 }, node("BiquadFilter", { type: "peaking", frequency: 700, Q: 0.5, gain: 7 }, dest)));
    const filter = (type, frequency, Q = 0.7, to = out) => node("BiquadFilter", { type, frequency, Q }, to);
    const dirt = (to = out) => node("WaveShaper", { curve: DRIVE }, to);
    // Schlag: schnell da, klingt aus. Fläche: schwillt an, steht, klingt ab
    const env = (t, len, vol, to = out, attack = 0.003) => { const g = node("Gain", { gain: 0 }, to), p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(vol, t + attack); p.exponentialRampToValueAtTime(vol * 0.001, t + len); return g; };
    const swell = (t, len, vol, a, r, to = out) => { const g = node("Gain", { gain: 0 }, to), p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(vol, t + a); p.setValueAtTime(vol, t + Math.max(a, len - r)); p.linearRampToValueAtTime(0, t + len); return g; };
    function osc(type, t, len, to, f0, f1 = f0, glide = len, detune = 0) {
      const o = node("Oscillator", { type, detune }, to); o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + glide);
      o.start(t); o.stop(t + len); return o;
    }
    function wind(t, len, to) { const s = node("BufferSource", { buffer: noiseBuffer(), loop: true }, to); s.start(t, rnd(0, 2.9)); s.stop(t + len); return s; }
    // Rauschstoß durch einen Filter, der von f0 nach f1 wandert
    function burst(t, len, vol, type, f0, f1 = f0, q = 0.7, attack = 0.002, to = out) { const f = filter(type, f0, q, env(t, len, vol, to, attack)); f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + len); wind(t, len, f); }
    const thump = (t, f0, f1, len, vol, to = out) => osc("sine", t, len, env(t, len, vol, to), f0, f1, len * 0.45);
    // Große Kriegstrommel: Fell, Kessel und Schlägel
    function drum(t, f, vol, len = 1, to = out) {
      const d = dirt(to); osc("sine", t, len, env(t, len, vol, d), f * 2.4, f, 0.07); osc("sine", t, len * 0.45, env(t, len * 0.45, vol * 0.5, d), f * 3.4, f * 1.6, 0.05);
      burst(t, 0.09, vol * 0.7, "lowpass", 1400, 300, 0.7, 0.001, to); burst(t, 0.3, vol * 0.25, "bandpass", 260, 150, 1.5, 0.002, to);
    }
    // Schwingendes Metall: Teiltöne abseits der Naturtonreihe, hohe klingen kürzer
    function metal(t, f, parts, len, vol, to = out) { parts.forEach((p, i) => { const l = len / (1 + i * 0.55); osc("sine", t, l, env(t, l, vol / (1 + i * 0.6), to, 0.001), f * p * rnd(0.996, 1.004)); }); }
    const anvil = (t, f, len, vol, to) => { metal(t, f, [1, 1.51, 2.76, 4.07, 5.4], len, vol, to); burst(t, 0.03, vol, "highpass", 2200, 2200, 0.7, 0.001, to); };
    const bell = (t, f, len, vol, to) => metal(t, f, [0.5, 1, 1.19, 1.5, 2, 2.74, 3.76], len, vol, to);
    // Schutt: viele kleine Brocken, erst dicht, dann vereinzelt
    function rubble(t, len, vol, n, lo = 250, hi = 1500) { for (let i = 0; i < n; i++) { const k = (i / n) ** 1.6; burst(t + k * len + rnd(0, 0.03), rnd(0.03, 0.11), vol * (1 - k * 0.8) * rnd(0.3, 1), "bandpass", rnd(lo, hi), rnd(lo * 0.6, lo), 2.5); } }
    // Kriegshorn: verstimmte Sägezähne, die beim Anblasen heller werden und von unten in den Ton ziehen
    function horn(t, m, len, vol, to = out, bright = 5) {
      const f = hz(m), a = Math.min(0.22, len * 0.3), lp = filter("lowpass", f, 1, swell(t, len, vol, a, Math.min(0.6, len * 0.45), to)), d = dirt(lp), mix = node("Gain", { gain: 0.3 }, d);
      lp.frequency.setValueAtTime(f * 1.2, t); lp.frequency.linearRampToValueAtTime(f * bright + 350, t + a * 1.6); lp.frequency.linearRampToValueAtTime(f * 1.5 + 80, t + len);
      for (const cents of [-9, 0, 8]) { const o = osc("sawtooth", t, len, mix, f * 0.95, f, a * 0.7, cents); if (len > 1) { const l = node("Gain", { gain: 0 }, o.detune); l.gain.setValueAtTime(0, t + 0.5); l.gain.linearRampToValueAtTime(9, t + len); osc("sine", t, len, l, 4.6); } }
      osc("triangle", t, len, mix, f * 0.5);
    }
    // Männerchor: Sägezähne durch die Formanten eines dunklen „o“ oder offenen „a“
    function choir(t, notes, len, vol, { attack = 0.8, release = 1.2, open = false } = {}, to = out) {
      const g = swell(t, len, vol, attack, release, to), mix = node("Gain", { gain: 1 / notes.length }, g); mix.disconnect();
      (open ? [[640, 5, 2.4], [1050, 7, 1.5], [2500, 9, 0.35]] : [[390, 5, 2.6], [760, 7, 1.3], [2300, 9, 0.14]]).forEach(([f, q, v]) => mix.connect(filter("bandpass", f, q, node("Gain", { gain: v }, g))));
      for (const m of notes) for (const s of [-1, 1]) { const o = osc("sawtooth", t, len, mix, hz(m), hz(m), len, s * rnd(5, 13)); osc("sine", t, len, node("Gain", { gain: rnd(5, 10) }, o.detune), rnd(4, 5.5)); }
    }
    // Brüllen: raue Stimme mit Flattern, fällt am Ende ab
    function roar(t, len, vol, f) {
      const g = swell(t, len, vol, len * 0.18, len * 0.6), flutter = node("Gain", { gain: 0.6 }, g), d = dirt(flutter), mix = node("Gain", { gain: 1 }, d); mix.disconnect();
      osc("sawtooth", t, len, node("Gain", { gain: 0.4 }, flutter.gain), 31, 19);
      for (const [q, v] of [[280, 3], [620, 2.2], [1250, 0.9]]) { const b = filter("bandpass", q, 3, node("Gain", { gain: v }, d)); b.frequency.setValueAtTime(q * 0.7, t); b.frequency.linearRampToValueAtTime(q * 1.25, t + len * 0.3); b.frequency.linearRampToValueAtTime(q * 0.6, t + len); mix.connect(b); }
      for (const k of [1, 1.03, 1.49]) { const o = osc("sawtooth", t, len, node("Gain", { gain: 0.35 }, mix), f * k); o.frequency.linearRampToValueAtTime(f * k * 1.5, t + len * 0.25); o.frequency.exponentialRampToValueAtTime(f * k * 0.55, t + len); }
      wind(t, len, node("Gain", { gain: 0.5 }, mix));
    }
    function blast(t, vol, len) { const d = dirt(); thump(t, 130, 30, len, vol, d); burst(t, len * 0.8, vol * 0.9, "lowpass", 2600, 70, 0.7, 0.002, d); burst(t, 0.04, vol * 0.5, "highpass", 1500); }
    return { node, filter, dirt, env, swell, osc, wind, burst, thump, drum, metal, anvil, bell, rubble, horn, choir, roar, blast };
  }

  /* ============================ Geräusche ============================
     len: Länge; vol: Lautstärke (die Puffer sind auf gleichen Spitzenwert gebracht); wet: Hallanteil; gap: Mindestabstand in Sekunden;
     n: Varianten, damit sich Häufiges nicht gleichförmig wiederholt; top: darf nie wegen zu vieler Stimmen entfallen; key: feste Tonhöhe */
  const SOUNDS = {
    // Oberfläche: Eisenriegel auf Stein
    ui:      { len: 0.5, vol: 0.54, wet: 0.35, gap: 0.05, n: 2, top: 1, make: i => { i.thump(0, 150, 62, 0.2, 0.9); i.burst(0, 0.05, 0.6, "lowpass", 1500, 300); i.metal(0.012, 310, [1, 1.51, 2.76], 0.3, 0.16); i.burst(0.06, 0.05, 0.25, "bandpass", 700, 400, 2); } },
    fail:    { len: 0.6, vol: 0.42, wet: 0.2, gap: 0.15, top: 1, make: i => { i.drum(0, 62, 0.8, 0.3); i.drum(0.13, 52, 0.9, 0.42); } },
    // Das Tor schwingt zu, die Trommeln rufen
    start:   { len: 4, vol: 0.62, wet: 0.5, gap: 1, top: 1, key: 1, make: i => { i.blast(0, 0.8, 1.3); i.anvil(0.02, 98, 1.8, 0.2); i.horn(0.35, 38, 3, 0.4); i.horn(0.35, 45, 3, 0.35); i.horn(0.5, 50, 2.8, 0.28); for (const [t, v] of [[0.7, 0.5], [1.05, 0.5], [1.4, 0.9]]) i.drum(t, 50, v, 1.3); } },
    build:   { len: 1.1, vol: 0.55, wet: 0.25, gap: 0.06, n: 2, make: i => { i.thump(0, 120, 42, 0.5, 1, i.dirt()); i.burst(0, 0.18, 0.7, "lowpass", 1100, 140); i.rubble(0.04, 0.5, 0.35, 14); i.anvil(0.16, 235, 0.45, 0.1); } },
    upgrade: { len: 2.4, vol: 0.46, wet: 0.45, gap: 0.12, top: 1, key: 1, make: i => { i.anvil(0, 220, 1.4, 0.3); i.thump(0, 110, 45, 0.6, 0.9); i.anvil(0.2, 294, 1.6, 0.26); i.drum(0.2, 55, 0.7, 1); i.choir(0.15, [50, 57, 62], 2.1, 0.5, { attack: 0.3, release: 1.4, open: true }); i.horn(0.2, 38, 1.7, 0.3); } },
    sell:    { len: 1.5, vol: 0.4, wet: 0.25, gap: 0.1, make: i => { i.blast(0, 0.45, 0.6); i.rubble(0, 1.1, 0.7, 34, 140, 900); } },
    coins:   { len: 1.3, vol: 0.36, wet: 0.35, gap: 0.15, top: 1, make: i => { i.thump(0, 130, 60, 0.25, 0.8); for (let k = 0; k < 9; k++) i.metal(0.02 + k * 0.045 + rnd(0, 0.03), rnd(900, 1500), [1, 1.51, 2.4], rnd(0.15, 0.4), rnd(0.05, 0.13)); i.horn(0.05, 45, 1.1, 0.25); } },
    ping:    { len: 2, vol: 0.42, wet: 0.45, gap: 0.2, top: 1, key: 1, make: i => { i.drum(0, 70, 0.6, 0.5); i.bell(0, 294, 1.9, 0.35); } },
    // Wellen
    wave:    { len: 4, vol: 0.6, wet: 0.55, gap: 1, top: 1, key: 1, make: i => { for (const [t, m, l] of [[0, 38, 1.1], [0.95, 45, 2.9]]) { i.horn(t, m, l, 0.5, undefined, 7); i.horn(t, m - 12, l, 0.4, undefined, 9); i.horn(t + 0.03, m + 7, l, 0.2); } for (const [t, v] of [[0, 0.8], [0.6, 0.4], [0.78, 0.5], [0.95, 1], [1.9, 0.6]]) i.drum(t, 48, v, 1.2); } },
    boss:    { len: 5.5, vol: 0.72, wet: 0.6, gap: 1, top: 1, key: 1, make: i => { for (const [t, m, l] of [[0, 38, 1.5], [1.3, 39, 1.3], [2.5, 32, 3]]) { i.horn(t, m, l, 0.5, undefined, 9); i.horn(t, m - 7, l, 0.42, undefined, 9); i.horn(t, m + 6, l, 0.22); i.drum(t, 40, 1, 1.8); i.drum(t + 0.2, 44, 0.5, 1); } i.choir(1.2, [38, 44, 50, 51], 4.2, 0.6, { attack: 1.4, release: 1.6, open: true }); i.bell(2.5, 73, 2.9, 0.3); } },
    roar:    { len: 2.8, vol: 0.6, wet: 0.5, gap: 0.5, n: 2, top: 1, make: i => { i.roar(0, 2.6, 0.8, 68); i.thump(0, 80, 28, 1.6, 0.8); } },
    done:    { len: 3.6, vol: 0.45, wet: 0.6, gap: 1, top: 1, key: 1, make: i => { i.drum(0, 50, 0.8, 1.4); [38, 50, 54, 57].forEach((m, k) => i.horn(k * 0.03, m, 3, 0.26)); i.choir(0, [50, 57, 62, 66], 3.4, 0.5, { attack: 0.5, release: 1.8, open: true }); } },
    leak:    { len: 2.8, vol: 0.62, wet: 0.5, gap: 0.3, top: 1, key: 1, make: i => { i.blast(0, 0.9, 1.1); i.anvil(0.01, 82, 1.8, 0.25); i.bell(0.02, 110, 2.6, 0.3); i.horn(0.05, 38, 1.5, 0.3, undefined, 8); i.horn(0.05, 39, 1.5, 0.3, undefined, 8); i.rubble(0.1, 0.9, 0.35, 16); } },
    // Tode
    kill:    { len: 0.7, vol: 0.46, wet: 0.2, gap: 0.05, n: 4, make: i => { i.thump(0, 135, 44, 0.3, 0.9, i.dirt()); i.burst(0, 0.1, 0.6, "bandpass", rnd(700, 1100), 260, 1.2); for (let k = 0; k < 4; k++) i.burst(rnd(0.01, 0.1), 0.03, 0.4, "bandpass", rnd(900, 2000), 600, 3); i.thump(0.16, 80, 40, 0.3, 0.45); } },
    crumble: { len: 1.2, vol: 0.50, wet: 0.25, gap: 0.06, n: 3, make: i => { i.blast(0, 0.5, 0.5); i.rubble(0.02, 0.8, 0.7, 24, 180, 1100); } },
    slain:   { len: 5, vol: 0.8, wet: 0.6, gap: 0.5, top: 1, key: 1, make: i => { i.roar(0, 2.2, 0.55, 58); i.blast(0.05, 0.7, 1.2); i.blast(0.95, 1, 2.2); i.rubble(1, 1.8, 0.5, 34, 120, 900); [38, 45, 50, 57].forEach(m => i.horn(1.05, m, 3.6, 0.24, undefined, 6)); i.choir(1, [50, 57, 62, 65], 3.8, 0.6, { attack: 0.25, release: 2.4, open: true }); } },
    // Türme
    pfeil:   { len: 0.4, vol: 0.26, wet: 0.12, gap: 0.05, n: 4, make: i => { i.thump(0, 190, 75, 0.12, 0.9); i.burst(0, 0.03, 0.5, "bandpass", 900, 500, 1.5); i.burst(0.015, 0.22, 0.4, "bandpass", rnd(1900, 2500), 700, 1.4, 0.03); } },
    klinge:  { len: 0.7, vol: 0.27, wet: 0.2, gap: 0.07, n: 4, make: i => { i.burst(0, 0.26, 0.8, "bandpass", 500, 1700, 1.4, 0.09); i.metal(0.1, rnd(380, 470), [1, 1.51, 2.76, 4.07], 0.5, 0.2); i.thump(0.1, 120, 55, 0.2, 0.7); } },
    kanone:  { len: 1.1, vol: 0.54, wet: 0.35, gap: 0.07, n: 3, make: i => { i.blast(0, 1, 0.75); i.thump(0.01, 85, 34, 0.9, 0.7); } },
    einschlag: { len: 1.4, vol: 0.51, wet: 0.35, gap: 0.08, n: 3, make: i => { i.blast(0, 0.9, 1); i.rubble(0.08, 0.8, 0.35, 16, 150, 900); } },
    frost:   { len: 0.8, vol: 0.27, wet: 0.4, gap: 0.07, n: 3, make: i => { i.burst(0, 0.55, 0.8, "bandpass", 1500, 260, 1.2, 0.05); i.thump(0, 140, 55, 0.3, 0.6); } },
    splitter: { len: 0.9, vol: 0.27, wet: 0.4, gap: 0.08, n: 3, make: i => { i.thump(0, 110, 48, 0.3, 0.8); for (let k = 0; k < 9; k++) i.metal(rnd(0, 0.18), rnd(700, 1900), [1, 2.76], rnd(0.08, 0.35), 0.1); i.burst(0, 0.3, 0.5, "bandpass", 1800, 500, 1); } },
    gift:    { len: 0.7, vol: 0.27, wet: 0.2, gap: 0.07, n: 3, make: i => { i.thump(0, 95, 48, 0.25, 0.9); i.burst(0, 0.4, 0.5, "lowpass", 900, 160, 4, 0.03); for (let k = 0; k < 5; k++) { const t = rnd(0.05, 0.4); i.osc("sine", t, 0.07, i.env(t, 0.07, 0.25), rnd(110, 170), rnd(220, 320)); } } },
    blitz:   { len: 1.6, vol: 0.48, wet: 0.45, gap: 0.09, n: 3, make: i => { i.burst(0, 0.07, 0.9, "highpass", 1300, 600); for (let k = 0; k < 7; k++) i.burst(rnd(0.01, 0.16), rnd(0.01, 0.04), rnd(0.3, 0.7), "bandpass", rnd(900, 3200), 700, 1.2); i.burst(0.02, 1.4, 0.8, "lowpass", 700, 60, 0.7, 0.02); i.thump(0.01, 90, 32, 0.8, 0.8); } },
    chaos:   { len: 1.4, vol: 0.45, wet: 0.5, gap: 0.09, n: 2, make: i => { i.osc("sawtooth", 0, 0.9, i.filter("lowpass", 700, 5, i.dirt(i.env(0, 0.9, 0.6, undefined, 0.05))), 110, 36); i.osc("sawtooth", 0, 0.9, i.filter("lowpass", 500, 3, i.env(0, 0.9, 0.5, undefined, 0.05)), 156, 51); i.thump(0, 100, 30, 1, 0.8); i.burst(0, 0.7, 0.4, "bandpass", 300, 1200, 2, 0.2); } },
    riss:    { len: 1.6, vol: 0.48, wet: 0.5, gap: 0.09, n: 2, make: i => { i.blast(0, 0.9, 1.1); i.bell(0, 82, 1.5, 0.25); i.metal(0, 116, [1, 1.41, 2.1], 1.1, 0.25); } },
    // Zauber im Koop
    zauber_frost:  { len: 2.6, vol: 0.55, wet: 0.55, gap: 0.2, top: 1, make: i => { i.burst(0, 1.8, 0.8, "bandpass", 1900, 220, 1.1, 0.12); i.thump(0.1, 110, 36, 1, 0.8); for (let k = 0; k < 14; k++) i.metal(rnd(0.05, 0.6), rnd(600, 1700), [1, 2.76], rnd(0.2, 0.8), 0.09); i.choir(0, [50, 57, 61], 2.4, 0.4, { attack: 0.3, release: 1.6 }); } },
    zauber_meteor: { len: 3, vol: 0.75, wet: 0.5, gap: 0.2, top: 1, make: i => { i.burst(0, 0.4, 0.6, "bandpass", 1600, 200, 1, 0.15); i.blast(0.2, 1, 2); i.thump(0.2, 75, 26, 1.8, 0.8); i.rubble(0.4, 1.8, 0.5, 32, 120, 900); } },
    zauber_rausch: { len: 2.6, vol: 0.6, wet: 0.45, gap: 0.2, top: 1, key: 1, make: i => { for (const [t, v] of [[0, 0.9], [0.18, 0.5], [0.36, 0.7], [0.54, 1]]) i.drum(t, 52, v, 0.9); for (const m of [38, 45, 50]) i.horn(0.1, m, 2.2, 0.3, undefined, 8); i.choir(0.5, [50, 57, 62], 2, 0.5, { attack: 0.15, release: 1.2, open: true }); } },
    // Ausgang der Partie
    win:     { len: 8.5, vol: 0.8, wet: 0.6, gap: 2, top: 1, key: 1, make: i => {
      const parts = [[0, 1.1, [38, 50, 57, 62]], [1, 0.6, [38, 50, 57, 65]], [1.5, 1.6, [34, 46, 58, 65, 70]], [3, 1.1, [36, 48, 60, 64, 67]], [4, 4.3, [38, 50, 57, 62, 66, 69]]];
      for (const [t, l, chord] of parts) { for (const m of chord) i.horn(t, m, l, 0.2, undefined, m < 50 ? 8 : 5); i.drum(t, 48, 0.9, 1.4); i.choir(t, chord.slice(1), l + 0.1, 0.5, { attack: 0.15, release: 0.5, open: true }); }
      for (let k = 0; k < 6; k++) i.drum(3.25 + k * 0.125, 58, 0.25 + k * 0.08, 0.4); i.blast(4, 0.7, 2); i.bell(4, 147, 4.3, 0.3);
    } },
    lose:    { len: 8.5, vol: 0.8, wet: 0.65, gap: 2, top: 1, key: 1, make: i => {
      i.blast(0, 1, 2.4); i.rubble(0.1, 2.6, 0.6, 46, 110, 800);
      for (const [t, l, chord] of [[0.6, 2.2, [38, 50, 53, 57]], [2.6, 2.2, [36, 48, 51, 55]], [4.6, 3.7, [31, 43, 46, 50]]]) { for (const m of chord) i.horn(t, m, l, 0.2, undefined, 4); i.choir(t, chord.slice(1), l + 0.2, 0.7, { attack: 0.6, release: 1 }); i.bell(t, 98, 3.4, 0.35); i.drum(t, 40, 0.9, 1.8); }
    } },
  };

  /* ============================ Menümusik ============================
     Langsamer Marsch in d-Moll, 60 Schläge je Minute. Vier Durchgänge zu acht Takten: fernes Horn, Aufmarsch, volles Heer, Stille vor der Schlacht */
  const BAR = 4;
  const CHORDS = [[38, 50, 57, 62, 65], [34, 46, 53, 62, 65], [31, 43, 55, 58, 62], [33, 45, 57, 61, 64], [38, 50, 57, 62, 65], [36, 48, 55, 60, 64], [34, 46, 53, 58, 65], [33, 45, 57, 61, 64]];
  const THEME = [[[0, 50, 2], [2, 57, 2]], [[0, 58, 3], [3, 57, 1]], [[0, 55, 2], [2, 58, 2]], [[0, 57, 4]], [[0, 62, 3], [3, 60, 1]], [[0, 60, 2], [2, 55, 2]], [[0, 58, 2], [2, 53, 2]], [[0, 57, 2], [2, 61, 2]]];   // Schlag, Note, Dauer
  function bar(i, t, n) {
    const part = Math.floor(n / 8) % 4, k = n % 8, chord = CHORDS[k], full = part === 2;
    // Grund: Bordun und Wind in den Tannen
    const low = i.filter("lowpass", 190, 1, i.swell(t, BAR + 1, 0.2, 1, 1)); for (const c of [-6, 5]) i.osc("sawtooth", t, BAR + 1, low, hz(chord[0]), undefined, undefined, c); i.osc("triangle", t, BAR + 1, low, hz(chord[0] + 12));
    const air = i.filter("bandpass", 420, 1.6, i.swell(t, BAR + 2, 0.1, 2, 2)); air.frequency.setValueAtTime(rnd(260, 420), t); air.frequency.linearRampToValueAtTime(rnd(500, 850), t + 3); air.frequency.linearRampToValueAtTime(rnd(260, 420), t + BAR + 2); i.wind(t, BAR + 2, air);
    i.choir(t, full ? chord.slice(1) : chord.slice(1, 4), BAR + 0.9, full ? 0.42 : part === 3 ? 0.34 : 0.24, { attack: 1, release: 1.2, open: full });
    if (k === 0 || part === 3 && k === 4) i.bell(t, hz(38), 6, 0.16);
    if (part === 0 || full) for (const [b, m, l] of THEME[k]) { i.horn(t + b, m, l + 0.25, full ? 0.24 : 0.17, undefined, full ? 6 : 3.5); if (full) i.horn(t + b, m - 12, l + 0.25, 0.2, undefined, 7); }
    // Trommeln: Herzschlag, dann Marsch, vor jedem neuen Durchgang ein Wirbel
    const beats = part === 0 ? [[0, 0.45]] : part === 3 ? (k % 2 ? [] : [[0, 0.35], [0.4, 0.22]]) : [[0, 0.7], [1.5, 0.3], [2, 0.5], [3, 0.35], [3.5, 0.4]];
    for (const [b, v] of beats) i.drum(t + b, 46, v, 1.3);
    if (k === 7 && part !== 2) for (let j = 0; j < 8; j++) i.drum(t + 2 + j * 0.25, 58, 0.08 + j * 0.05, 0.35);
    if (full && k % 4 === 0) i.anvil(t, 98, 2.4, 0.07);
    // Tiefe Streicher treiben in Achteln
    if (part === 1 || full) for (let j = 0; j < 8; j++) { const at = t + j * 0.5, m = chord[1] - (chord[1] > 45 ? 12 : 0) + [0, 0, 7, 0, 12, 0, 7, 0][j], lp = i.filter("lowpass", 520, 1.5, i.env(at, 0.46, j % 4 ? 0.13 : 0.2, undefined, 0.03)); for (const c of [-7, 7]) i.osc("sawtooth", at, 0.46, lp, hz(m), undefined, undefined, c); }
  }

  async function render(def) {
    const c = new OfflineAudioContext(1, Math.ceil(def.len * RATE), RATE); def.make(instruments(c, c.destination));
    const b = await c.startRendering(), d = b.getChannelData(0), fade = 0.04 * RATE; let peak = 1e-6;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < d.length; i++) d[i] *= 0.9 / peak * Math.min(1, (d.length - i) / fade);
    return b;
  }

  /* ============================ Ausgabe ============================ */
  const LOUD = 0.85, MUSIC = 0.4, VOICES = 26;     // Gesamtpegel, Musik, gleichzeitige Geräusche
  // Hall und Begrenzer, gemeinsam für alles. Liefert die Eingänge
  function mixer(c) {
    const limit = c.createDynamicsCompressor(), out = c.createGain(), dry = c.createGain(), wet = c.createGain(), room = c.createConvolver();
    limit.threshold.value = -12; limit.ratio.value = 8; limit.attack.value = 0.004; limit.release.value = 0.22; room.buffer = hall(c.sampleRate); out.gain.value = LOUD;
    dry.connect(limit); wet.connect(room).connect(limit); limit.connect(out).connect(c.destination);
    return { out, dry, wet };
  }
  function createSound({ muted = false } = {}) {
    const bank = {}, last = {}; let c = null, mix = null, voices = 0, wanted = false, score = null, hold = 0;
    try { c = new AudioContext(); mix = mixer(c); if (muted) mix.out.gain.value = 0; c.onstatechange = refresh; }
    catch (e) { console.warn("Ton nicht verfügbar", e); c = null; }      // ohne Ton spielbar
    const running = () => !!c && c.state === "running";
    const ready = (async () => { if (c) for (const [name, def] of Object.entries(SOUNDS)) { bank[name] = []; for (let k = 0; k < (def.n || 1); k++) bank[name].push(await render(def)); } })().catch(e => console.warn("Ton nicht verfügbar", e));

    // gain, pan: Lage im Bild; delay in Sekunden
    function play(name, { gain = 1, pan = 0, delay = 0 } = {}) {
      const def = SOUNDS[name], set = bank[name];
      if (muted || !running() || document.hidden || !set || !set.length || gain < 0.02) return;
      const now = c.currentTime; if (now - (last[name] ?? -9) < def.gap || voices >= VOICES && !def.top) return;
      last[name] = now; voices++;
      const s = c.createBufferSource(), g = c.createGain(), p = c.createStereoPanner(), w = c.createGain();
      s.buffer = set[Math.floor(Math.random() * set.length)]; if (!def.key) s.playbackRate.value = rnd(0.92, 1.07);
      g.gain.value = def.vol * gain * (def.top ? 1 : rnd(0.8, 1)); p.pan.value = pan; w.gain.value = def.wet;
      s.connect(g).connect(p); p.connect(mix.dry); p.connect(w).connect(mix.wet);
      s.onended = () => { voices--; p.disconnect(); w.disconnect(); }; s.start(now + delay);
      if (name === "win" || name === "lose") hold = now + def.len - 1;       // die Menümusik wartet das Ende ab
    }

    // Musik läuft, solange ein Menü offen, der Ton an und das Fenster sichtbar ist
    function refresh() {
      const on = wanted && !muted && running() && !document.hidden;
      if (on && !score) {
        const g = c.createGain(), w = c.createGain(), at = Math.max(c.currentTime + 0.1, hold); g.gain.value = MUSIC; w.gain.value = 0.7; g.connect(mix.dry); g.connect(w).connect(mix.wet);
        const own = score = { g, w, n: 0, at, kit: instruments(c, g), timer: 0 };
        const fill = () => { if (own.at < c.currentTime) own.at = c.currentTime + 0.1; while (own.at < c.currentTime + 2.5) { bar(own.kit, own.at, own.n++); own.at += BAR; } };
        fill(); own.timer = setInterval(fill, 400);
      } else if (!on && score) {
        const { g, w, timer } = score; score = null; clearInterval(timer);
        g.gain.setValueAtTime(MUSIC, c.currentTime); g.gain.linearRampToValueAtTime(0, c.currentTime + 1.4);
        setTimeout(() => { g.disconnect(); w.disconnect(); }, 1600);
      }
    }
    document.addEventListener("visibilitychange", refresh);
    return {
      play, ready,
      get broken() { return !c; },
      get running() { return running(); },
      get playing() { return !!score; },
      wake() { if (c && !running()) c.resume().catch(() => {}); },           // Browser geben Ton erst nach einer Eingabe frei
      music(on) { wanted = on; refresh(); },
      mute(v) { muted = v; if (c) mix.out.gain.setTargetAtTime(v ? 0 : LOUD, c.currentTime, 0.05); refresh(); },
    };
  }
  return Object.assign(createSound, { SOUNDS, BAR, RATE, instruments, bar, render, mixer });   // Bausteine für Tests
})();
