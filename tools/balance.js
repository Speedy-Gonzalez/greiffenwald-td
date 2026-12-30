"use strict";
/* Balancing messen: Künstliche Spieler (Bots) spielen viele Partien ohne Grafik.
     npm run balance                                   alles
     npm run balance -- --spieler 1,5-8 --stufe normal Auswahl
     npm run balance -- --bot passend,nur-pfeil --partien 10
     npm run balance -- --spieler 4 --bot passend --zauber ohne,gemischt    mit und ohne Zauber im Vergleich
     npm run balance -- --spieler 4 --bot passend --pruefung nie,eile,horde  Prüfungen im Vergleich
     npm run balance -- --level 1-6                    Level der Kampagne, nach Nummer oder Schlüssel; „alle“ für alle
     npm run balance -- --json ergebnis.json           Rohdaten dazu
   Gleiche Einstellungen liefern gleiche Ergebnisse. Bots spielen schlechter als geübte Menschen:
   Aussagekräftig ist der Vergleich zwischen ihnen, nicht die Siegquote für sich. */
const { Worker, isMainThread, parentPort } = require("node:worker_threads"), os = require("node:os"), fs = require("node:fs");
const { MAX_PLAYERS, mapFor, livesFor, MAPS, LEVELS, VERSUS, LEVEL_DMG, TOWERS, TYPES, DIFFS, waveInfo, escortInfo, upCost, specCost, FORMS, SPECS, SPELLS, TRIALS, meteorDmg, createSim } = require("../sim.js");

const SINGLE = ["pfeil", "klinge", "kanone", "frost", "gift", "blitz"];
/* goal: spielt im Level auf Stern 3. allow: erlaubte Türme. random: baut wahllos am Weg, wie ein Anfänger. early: ruft Wellen sofort. weak: Der erste Spieler baut wahllos, die übrigen spielen wie „passend“ */
const BOTS = {
  passend: { allow: TYPES }, "früh": { allow: TYPES, early: true }, zufall: { allow: TYPES, random: true }, "ein-schwacher": { allow: TYPES, weak: true }, ziel: { allow: TYPES, goal: true },
  ...Object.fromEntries(SINGLE.map(t => ["nur-" + t, { allow: [t, "wall", ...(TOWERS[t].air ? [] : ["pfeil"])] }])),   // ohne Luftabwehr wäre jeder Flieger das Ende
  ...Object.fromEntries(TYPES.map(t => ["ohne-" + t, { allow: TYPES.filter(o => o !== t) }])),
};
const FROST = 0.5;                       // wie hoch die Bots Verlangsamung bewerten; ausprobiert, mit 1 kaufen sie zu viele Frosttürme
const LIMIT = 150;                       // Spielminuten, danach gilt eine Partie als festgefahren
const COOP_BOTS = ["passend", "zufall"];
// Zauber der Bots im Koop: gemischt = reihum verteilt, sonst alle denselben. Prüfungen: immer = die erste angebotene, zufall = jeder stimmt zufällig, eine bestimmte = nur für diese
const CASTS = ["ohne", "gemischt", ...Object.keys(SPELLS)], VOTES = ["nie", "immer", "zufall", ...Object.keys(TRIALS)];

/* ============================ Ein Bot je Spieler ============================ */
function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; }
const near = (x, y, a, b) => Math.sqrt((x - a) ** 2 + (y - b) ** 2);

function createBot(sim, p, cfg, r, { casts, votes, luck }) {
  const goal = cfg.goal && sim.map.stars ? sim.map.stars.goal : {}, allow = cfg.allow.filter(t => (!sim.map.towers || sim.map.towers.includes(t)) && t !== goal.without);      // im Level nur, was es dort gibt
  const full = type => goal.towers !== undefined && type !== "wall" && sim.S.towers.filter(t => t.type !== "wall").length >= goal.towers;
  const { land } = sim.map, lanes = sim.lanes, W = land[0].length, H = land.length;
  const weight = lanes.map(l => l.owner === p ? 1 : 0), coop = sim.S.players.length > 1;
  const ways = lanes.map((_, k) => k).filter(k => weight[k]);
  // Fliegerweg: gerade Linien, in Schritten von etwa einem Feld
  const air = lanes.map(l => l.points.slice(1).flatMap((b, i) => { const a = l.points[i], n = Math.ceil(near(...a, ...b)); return Array.from({ length: n }, (_, k) => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }));
  let of = null, ground = [], length = 0, plan = null, planned = "";
  const pathLength = f => f.reduce((sum, legs, k) => sum + weight[k] * legs.reduce((n, d, i) => n + d[lanes[k].points[i][1] * W + lanes[k].points[i][0]], 0), 0);
  // Nur die eigenen Bahnen; ein unveränderter Weg bleibt dasselbe Array, damit known weiter gilt
  function look() {
    if (of === sim.fields) return;
    of = sim.fields; length = pathLength(of);
    for (const k of ways) { const g = sim.route(of, k), old = ground[k]; if (!old || old.length !== g.length || g.some((c, i) => c[0] !== old[i][0] || c[1] !== old[i][1])) ground[k] = g; }
  }
  // Wie viele Wegfelder liegen in Reichweite? Gemerkt, bis sich der Weg ändert
  const known = new WeakMap();
  const cover = (path, x, y, range) => {
    let m = known.get(path); if (!m) known.set(path, m = new Map());
    const k = x + 256 * (y + 256 * Math.round(range * 10)); let n = m.get(k);
    if (n === undefined) { n = 0; for (const [a, b] of path) if ((a - x) ** 2 + (b - y) ** 2 <= range * range) n++; m.set(k, n); }
    return n;
  };
  const coverAll = (x, y, range) => ways.reduce((n, k) => n + cover(ground[k], x, y, range), 0);
  const rangeAt = (d, type, lvl) => d.range + (type === "klinge" ? 0 : lvl * 0.2);

  // Erwarteter Schaden eines Turms an einer ganzen Welle: Schaden/s × Zeit in Reichweite × getroffene Gegner
  function damage(type, lvl, x, y, w, spec) {
    const d = spec === undefined ? TOWERS[type] : FORMS[type][spec];
    if (!d.dmg || (w.fly ? !d.air : !d.ground)) return 0;
    const hits = w.boss ? 1 : type === "klinge" ? 3 : d.chain ? Math.min(4, 0.7 + d.chain / 2) : d.splash ? 1 + d.splash : d.multi || 1;
    const direct = w.immune && d.atk === "magie" ? 0 : d.dmg / d.cd * VERSUS[d.atk][w.armor] * hits;
    const sick = d.dot ? Math.min(w.count, 4 / d.cd) : 0;             // Gift wirkt 4 s, jeder Schuss sucht einen unvergifteten Gegner
    return (direct + (d.dot || 0) * sick * VERSUS.normal[w.armor]) * LEVEL_DMG[lvl] * (w.boss && d.boss || 1) * cover(w.fly ? air[w.lane] : ground[w.lane], x, y, rangeAt(d, type, lvl)) / w.speed;
  }
  const mine = () => sim.S.towers.filter(t => t.owner === p);
  function spots(n) {
    const out = [], cells = ways.flatMap(k => ground[k]);
    for (let i = 0; i < n * 12 && out.length < n; i++) {
      const [a, b] = cells[Math.floor(r() * cells.length)], x = a + Math.floor(r() * 5) - 2, y = b + Math.floor(r() * 5) - 2;
      if (x > 0 && y > 0 && x < W - 1 && y < H - 1 && land[y][x] === "." && !sim.S.grid[y * W + x] && (z => z === p || !sim.S.players[z])(sim.zoneOf(x, y)) && !out.some(o => o[0] === x && o[1] === y)) out.push([x, y]);
    }
    return out;
  }
  const allowed = (type, x, y) => { if (full(type)) return null; const c = sim.checkBuild(p, type, x, y); return !c.err || /Nicht genug/.test(c.err) ? c : null; };

  // Beste Ausgabe: größter Zugewinn je Gold über die nächsten fünf Wellen; schwach abgedeckte Wellen zählen mehr
  function think() {
    look();
    const S = sim.S, me = S.players[p], own = mine(), waves = [];
    for (let n = Math.max(1, S.wave + (S.timer === null ? 0 : 1)); n <= Math.min(sim.lastWave, S.wave + 5); n++) for (const k of ways) { const w = lanes[k].side ? escortInfo(n) : sim.waveOf(n); waves.push({ ...w, lane: k, after: n - S.wave, count: w.boss ? 1 : w.count * lanes[k].share }); }
    const have = waves.map(w => own.reduce((n, t) => n + damage(t.type, t.lvl, t.x, t.y, w, t.spec) * (1 + (t.haste || 0)), 0));
    const need = waves.map(w => w.hp * w.count * S.hpMul * DIFFS[S.diff].hp);
    const gain = add => waves.reduce((n, w, i) => n + Math.log1p(add(w, i) / (have[i] + need[i] * 0.3)) * 0.9 ** w.after, 0);
    let best = null;
    const offer = (value, gold, cmd) => { if (value > 0 && (!best || value / gold > best.score)) best = { score: value / gold, gold, cmd }; };
    const frost = own.filter(t => t.type === "frost").length;
    const support = (type, lvl, x, y, w, i) => type === "frost" && !w.immune ? have[i] * FROST * TOWERS.frost.slow[lvl] * (w.boss ? 0.5 : 1) / (1 + frost)
      : type === "trommel" ? own.reduce((n, t) => n + (near(x, y, t.x, t.y) <= TOWERS.trommel.range ? damage(t.type, t.lvl, t.x, t.y, w) * Math.max(0, TOWERS.trommel.aura[lvl] - (t.haste || 0)) : 0), 0) : 0;
    for (const t of own) {
      const sc = coop && specCost(t); if (sc && sc.wood <= me.wood) for (const k of [0, 1]) offer(gain(w => damage(t.type, 3, t.x, t.y, w, k) - damage(t.type, 3, t.x, t.y, w)), sc.gold, { c: "spec", id: t.id, k });
      const c = upCost(t); if (!c || c.wood > me.wood) continue;
      const now = t.type === "frost" ? 1 : 0;
      offer(gain((w, i) => damage(t.type, t.lvl + 1, t.x, t.y, w) - damage(t.type, t.lvl, t.x, t.y, w) + support(t.type, t.lvl + 1, t.x, t.y, w, i) - now * support(t.type, t.lvl, t.x, t.y, w, i)), c.gold, { c: "up", id: t.id });
    }
    const list = spots(24);
    // Umweg: verlängert die Zeit unter Beschuss für alle Bodengegner. Nur die aussichtsreichsten Plätze prüfen, das ist teuer
    const detour = new Map(), checked = (type, s) => { const k = String(s); if (!detour.has(k)) { const c = allowed(type, ...s); detour.set(k, c && (sim.S.grid[s[1] * W + s[0]] ? 0 : Math.max(0, sim.lengthWithout(ways, s[1] * W + s[0]) / length - 1))); } return detour.get(k); };
    for (const type of allow) {
      const d = TOWERS[type]; if ((d.wood || 0) > me.wood) continue;
      const rough = s => type === "wall" ? r() : type === "trommel" ? own.filter(t => near(...s, t.x, t.y) <= d.range).length : coverAll(...s, d.range);
      for (const [s] of list.map(s => [s, rough(s)]).sort((a, b) => b[1] - a[1]).slice(0, type === "wall" ? 10 : 4)) {
        const extra = checked(type, s); if (extra === null) continue;
        offer(gain((w, i) => damage(type, 0, ...s, w) + support(type, 0, ...s, w, i) + (w.fly ? 0 : have[i] * extra)), d.gold, { c: "build", t: type, x: s[0], y: s[1] });
      }
    }
    return best;
  }
  function gamble() {
    look();
    const own = mine();
    if (own.length && r() < 0.4) { const t = own[Math.floor(r() * own.length)], c = upCost(t); if (c && c.wood <= sim.S.players[p].wood) return { gold: c.gold, cmd: { c: "up", id: t.id } }; }
    const type = allow[Math.floor(r() * allow.length)], s = spots(1)[0];
    return s && (TOWERS[type].wood || 0) <= sim.S.players[p].wood && allowed(type, ...s) ? { gold: TOWERS[type].gold, cmd: { c: "build", t: type, x: s[0], y: s[1] } } : null;
  }
  // Zaubern, sobald es sich lohnt. Ziele sind Felder mit Gegnern oder eigene Türme, auch in fremden Gebieten
  function cast() {
    const S = sim.S, me = S.players[p], z = SPELLS[me.spell]; if (!z || S.wave < 1 || me.cool > 0) return;
    if (!z.aim) { sim.apply(p, { c: "cast" }); return; }
    const foes = S.creeps.filter(c => !c.dead); if (!foes.length) return;
    const inside = (list, a) => list.filter(o => near(o.x, o.y, a.x, a.y) <= z.r), dmg = meteorDmg(S.wave), guns = S.towers.filter(t => TOWERS[t.type].dmg);
    const worth = {
      meteor: a => inside(foes, a).reduce((n, c) => n + Math.min(c.hp, dmg), 0) / dmg,
      frost: a => inside(guns, a).length ? inside(foes, a).reduce((n, c) => n + (c.boss ? 6 : 1), 0) : 0,
      rausch: a => inside(foes, a).length ? inside(guns, a).reduce((n, t) => n + t.spent, 0) / 200 : 0,
    }[me.spell];
    let best = null, top = 0; const from = me.spell === "rausch" ? guns : foes, gap = Math.max(1, Math.ceil(from.length / 40));
    for (let i = 0; i < from.length; i += gap) { const v = worth(from[i]); if (v > top) { top = v; best = from[i]; } }
    const boss = me.spell === "meteor" && foes.some(c => c.boss);
    if (best && top >= (me.spell === "rausch" ? Math.min(5, S.wave / 2) : boss ? 1 : 4)) sim.apply(p, { c: "cast", x: Math.round(best.x), y: Math.round(best.y) });
  }
  let voted = 0;
  function vote() {
    const v = sim.S.vote; if (!v || voted === v.wave) return; voted = v.wave;
    const k = votes === "nie" ? 0 : votes === "immer" ? 1 : votes === "zufall" ? Math.floor(luck() * 3) : v.offer.indexOf(votes) + 1;
    sim.apply(p, { c: "vote", k });
  }
  return function act() {
    vote(); if (casts !== "ohne") cast();
    for (let i = 0; i < 8; i++) {
      const key = `${sim.S.wave},${sim.S.timer === null},${sim.S.players[p].wood}`;
      if (!plan || planned !== key) { plan = cfg.random || cfg.weak && !p ? gamble() : think(); planned = key; }
      if (!plan || sim.S.players[p].gold < plan.gold) return;       // darauf sparen
      sim.apply(p, plan.cmd); plan = null;                           // scheitert es, etwa weil ein Gegner im Weg steht, neu planen
    }
  };
}

/* ============================ Eine Partie ============================ */
// level: Schlüssel in LEVELS, dann mit players 1 und diff „normal“
function play({ players, diff, bot, seed, zauber = "gemischt", pruefung = "nie", level }) {
  const cfg = BOTS[bot], lost = {}, bounty = Array(players).fill(0), leaks = Array(players).fill(0); let saved = 0; const specs = {}, casts = {}, trials = {};
  const home = c => sim.lanes[c.lane].owner;
  const sim = createSim({
    leaked(c, cost) { lost[c.w] = (lost[c.w] || 0) + cost; leaks[home(c)] += cost; },
    killed(c, who) { if (who >= 0) { bounty[who] += c.gold; if (home(c) !== who) saved++; } },
    cast(p, k) { casts[k] = (casts[k] || 0) + 1; }, voteDone(k) { if (k) trials[k] = (trials[k] || 0) + 1; },
  });
  const r = rng(seed * 7919 + players * 101), all = Object.keys(SPELLS), luck = rng(seed * 6007 + players),
    S = sim.reset(diff, players, { spells: Array.from({ length: players }, (_, p) => SPELLS[zauber] ? zauber : all[(p + seed) % all.length]), seed: seed * 2654435, level }), own = rng(seed * 104729 + players), bots = S.players.map((_, p) => createBot(sim, p, cfg, cfg.weak && !p ? own : r, { casts: zauber, votes: pruefung, luck }));
  for (let i = 0; i < 60 * 60 * LIMIT && !S.over; i++) {
    if (i % 30 === 0) { for (const b of bots) b(); if (cfg.early && S.timer !== null && S.wave) S.players.forEach((_, p) => sim.apply(p, { c: "ready", v: true })); }
    sim.step();
  }
  const spent = {}; for (const t of S.towers) spent[t.type] = (spent[t.type] || 0) + t.spent;
  for (const t of S.towers) if (t.spec !== undefined) { const k = SPECS[t.type][t.spec].name; specs[k] = (specs[k] || 0) + 1; }
  return { ...(level !== undefined && { level, stars: sim.goals().map(ok => S.won && ok) }), players, diff, bot, seed, zauber, pruefung, casts, trials, done: S.over, won: S.won, wave: S.won ? sim.lastWave : S.wave - 1, lives: S.lives, minutes: S.time / 60, lost, bounty, leaks, saved, spent, specs, towers: S.towers.length, left: S.players.map(q => q.gold) };
}

/* ============================ Auswertung ============================ */
const mean = a => a.length ? a.reduce((n, v) => n + v, 0) / a.length : 0, one = v => v.toFixed(1).replace(".", ","), pct = v => Math.round(v * 100) + " %";
function table(head, rows) {
  const all = [head, ...rows].map(r => r.map(String)), w = head.map((_, i) => Math.max(...all.map(r => r[i].length)));
  all.forEach((r, k) => { console.log("  " + r.map((v, i) => i ? v.padStart(w[i]) : v.padEnd(w[i])).join("  ")); if (!k) console.log("  " + w.map(n => "-".repeat(n)).join("  ")); });
}
const cell = g => g.length ? `${one(mean(g.map(x => x.wave)))} / ${pct(mean(g.map(x => +x.won)))}` : "";
function report(res, counts, diffs, bots) {
  for (const n of counts) {
    const here = res.filter(x => x.players === n), used = bots.filter(b => here.some(x => x.bot === b)); if (!used.length) continue;
    console.log(`\n${MAPS[mapFor(n)].name} (${n} Spieler): überstandene Wellen im Schnitt / Siegquote`);
    table(["Bot", ...diffs.map(d => DIFFS[d].name)], used.map(b => [b, ...diffs.map(d => cell(here.filter(x => x.bot === b && x.diff === d)))]));
    const good = here.filter(x => x.bot === "passend"); if (!good.length) continue;
    console.log("\n  Bot „passend“: hier gingen die meisten Leben verloren (Leben je Partie)");
    for (const d of diffs) {
      const g = good.filter(x => x.diff === d), sum = {}; for (const x of g) for (const [w, n] of Object.entries(x.lost)) sum[w] = (sum[w] || 0) + n / g.length;
      console.log(`  ${DIFFS[d].name}: ${Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w, n]) => `${w}. ${waveInfo(+w).name} ${one(n)}`).join(", ") || "keine"}`);
    }
    const spent = {}; for (const x of good) for (const [t, n] of Object.entries(x.spent)) spent[t] = (spent[t] || 0) + n;
    const total = Object.values(spent).reduce((a, b) => a + b, 0);
    console.log(`  Gold in Türmen am Ende: ${Object.entries(spent).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${TOWERS[t].name} ${pct(n / total)}`).join(", ")}`);
    console.log(`  Türme am Ende: ${Math.round(mean(good.map(x => x.towers)) / n)} je Spieler, Spieldauer ${Math.round(mean(good.map(x => x.minutes)))} Minuten bei einfachem Tempo`);
    if (n > 1) {
      const specs = {}; for (const x of good) for (const [k, v] of Object.entries(x.specs)) specs[k] = (specs[k] || 0) + v / good.length;
      console.log(`  Spezialisierungen je Partie: ${Object.entries(specs).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${one(n)}`).join(", ") || "keine"}`);
      console.log("\n  Verteilung zwischen den Spielern (Bot „passend“, alle Stufen)");
      table(["Spieler", "Kopfgeld", "Leben verloren durch eigene Wellen", "Gold übrig"], Array.from({ length: n }, (_, k) => [k + 1, Math.round(mean(good.map(x => x.bounty[k]))), one(mean(good.map(x => x.leaks[k]))), Math.round(mean(good.map(x => x.left[k])))]));
      console.log(`  Von Mitspielern erledigte Gegner: ${one(mean(good.map(x => x.saved)))} je Partie.`);
    }
  }
  // Zauber und Prüfungen: gleiche Partien, nur diese Einstellung ist anders
  const kinds = [...new Set(res.map(x => `${x.zauber}|${x.pruefung}`))];
  if (kinds.length > 1) for (const b of bots) for (const n of counts.filter(n => n > 1)) {
    const g = res.filter(x => x.bot === b && x.players === n); if (!g.length) continue;
    console.log(`\nBot „${b}“, ${n} Spieler, nach Zauber und Prüfung: überstandene Wellen im Schnitt / Siegquote / Anteil verlorener Leben / Gold in Türmen je Spieler`);
    table(["Zauber, Prüfung", ...diffs.map(d => DIFFS[d].name)], kinds.map(k => [k.replace("|", ", "), ...diffs.map(d => { const h = g.filter(x => `${x.zauber}|${x.pruefung}` === k && x.diff === d); return h.length ? `${cell(h)} / ${pct(1 - mean(h.map(x => x.lives)) / livesFor(d, n))} / ${Math.round(mean(h.map(x => Object.values(x.spent).reduce((a, v) => a + v, 0))) / n)}` : ""; })]));
  }
  // Verlorene Leben in Prozent der vorhandenen: vergleichbar über alle Spielerzahlen
  if (counts.length > 1) for (const b of bots.filter(b => res.some(x => x.bot === b))) {
    console.log(`\nBot „${b}“ nach Spielerzahl: überstandene Wellen im Schnitt / Siegquote / Anteil verlorener Leben`);
    table(["Spieler", ...diffs.map(d => DIFFS[d].name)], counts.map(n => [n, ...diffs.map(d => { const g = res.filter(x => x.players === n && x.bot === b && x.diff === d); return g.length ? `${cell(g)} / ${pct(1 - mean(g.map(x => x.lives)) / livesFor(d, n))}` : ""; })]));
  }
  const open = res.filter(x => !x.done).length; if (open) console.log(`\nAchtung: ${open} Partien nach ${LIMIT} Spielminuten abgebrochen.`);
}

// Je Level: Siege und verlorene Leben jedes Bots und die Wellen, in denen sie verloren gingen
function reportLevels(res, levels, bots) {
  for (const k of levels) {
    const m = LEVELS[k], here = res.filter(x => x.level === k), { start } = m;
    console.log(`\nLevel ${levelKeys.indexOf(k) + 1}, ${m.name} (${k}): ${m.waves.length} Wellen, ${start.lives} Leben, ${start.gold} Gold, Gegnerstärke ${String(m.hp).replace(".", ",")}`);
    table(["Bot", "Siegquote", "überstandene Wellen", "Leben verloren", "höchstens", "Stern 2", "Stern 3", "Türme", "Minuten"], bots.filter(b => here.some(x => x.bot === b)).map(b => {
      const g = here.filter(x => x.bot === b), gone = g.map(x => start.lives - x.lives);
      return [b, pct(mean(g.map(x => +x.won))), one(mean(g.map(x => x.wave))), one(mean(gone)), Math.max(...gone), pct(mean(g.map(x => +x.stars[0]))), pct(mean(g.map(x => +x.stars[1]))), Math.round(mean(g.map(x => x.towers))), one(mean(g.map(x => x.minutes)))];
    }));
    console.log("\n  Wellen, die Leben kosteten (Leben je Partie)");
    for (const b of bots) {
      const g = here.filter(x => x.bot === b), sum = {}; if (!g.length) continue;
      for (const x of g) for (const [w, n] of Object.entries(x.lost)) sum[w] = (sum[w] || 0) + n / g.length;
      console.log(`  ${b}: ${Object.entries(sum).sort((a, b) => a[0] - b[0]).map(([w, n]) => `${w}. ${waveInfo(1, m.waves[w - 1][0]).name} ${n < 0.1 ? "unter 0,1" : one(n)}`).join(", ") || "keine"}`);
    }
  }
  const open = res.filter(x => !x.done).length; if (open) console.log(`\nAchtung: ${open} Partien nach ${LIMIT} Spielminuten abgebrochen.`);
}
const levelKeys = Object.keys(LEVELS);
// „1-3,raeuberfurt“ -> Schlüssel in der Reihenfolge der Kampagne; null, wenn etwas davon kein Level ist. Bereiche dürfen über das letzte Level hinausgehen
function pickLevels(text) {
  if (text === "alle") return levelKeys;
  const out = new Set();
  for (const part of text.split(",")) {
    const [, a, b] = part.match(/^(\d+)-(\d+)$/) || [], list = a ? levelKeys.slice(Math.max(0, a - 1), b) : [/^\d+$/.test(part) ? levelKeys[part - 1] : levelKeys.find(k => k === part)];
    if (!list.length || list.includes(undefined)) return null;
    for (const k of list) out.add(k);
  }
  return levelKeys.filter(k => out.has(k));
}
// Ohne --bot: die allgemeinen Spielweisen und je Turm des Levels einer, der auf ihn verzichtet, sofern noch ein Angriffsturm bleibt
const botsFor = level => { const { towers } = LEVELS[level]; return ["passend", "ziel", "früh", "zufall", ...towers.filter(t => towers.some(o => o !== t && TOWERS[o].dmg)).map(t => "ohne-" + t)]; };

async function main() {
  const { values: o } = require("node:util").parseArgs({ options: { spieler: { type: "string" }, stufe: { type: "string" }, bot: { type: "string" }, zauber: { type: "string", default: "gemischt" }, pruefung: { type: "string", default: "nie" }, partien: { type: "string", default: "4" }, level: { type: "string" }, json: { type: "string" } } });
  const levels = o.level === undefined ? null : pickLevels(o.level);
  if (o.level !== undefined && !levels) { console.error(`Unbekannt bei --level: ${o.level}. Möglich: alle, 1 bis ${levelKeys.length}, ${levelKeys.join(", ")}`); process.exit(1); }
  if (levels && (o.spieler || o.stufe || o.zauber !== "gemischt" || o.pruefung !== "nie")) { console.error("Level gibt es nur allein und ohne Schwierigkeitsstufe: --level geht nur zusammen mit --bot, --partien und --json."); process.exit(1); }
  const pick = (v, all, what) => { if (!v) return all; const l = v.split(","), bad = l.find(x => !all.includes(x)); if (bad !== undefined) { console.error(`Unbekannt bei --${what}: ${bad}. Möglich: ${all.join(", ")}`); process.exit(1); } return l; };
  const counts = pick(o.spieler && o.spieler.replace(/(\d+)-(\d+)/g, (_, a, b) => Array.from({ length: Math.max(0, Math.min(99, b) - a + 1) }, (_, i) => +a + i).join()), Array.from({ length: MAX_PLAYERS }, (_, i) => String(i + 1)), "spieler").map(Number), diffs = pick(o.stufe, Object.keys(DIFFS), "stufe"), bots = pick(o.bot, Object.keys(BOTS), "bot"), casts = pick(o.zauber, CASTS, "zauber"), votes = pick(o.pruefung, VOTES, "pruefung"), games = Number(o.partien);
  if (!Number.isInteger(games) || games < 1) { console.error("--partien braucht eine ganze Zahl ab 1."); process.exit(1); }
  const jobs = [];
  if (levels) for (const level of levels) for (const bot of o.bot ? bots : botsFor(level)) for (let seed = 1; seed <= games; seed++) jobs.push({ level, players: 1, diff: "normal", bot, seed });
  else for (const players of counts) for (const diff of diffs) for (const bot of bots) if (players === 1 || o.bot || COOP_BOTS.includes(bot)) for (const zauber of players > 1 ? casts : casts.slice(0, 1)) for (const pruefung of players > 1 ? votes : votes.slice(0, 1)) for (let seed = 1; seed <= games; seed++) jobs.push({ players, diff, bot, seed, zauber, pruefung });
  jobs.sort((a, b) => b.players - a.players);                                // lange Partien zuerst, dann sind alle Kerne bis zum Schluss beschäftigt
  const res = [], n = Math.min(jobs.length, Math.max(1, os.availableParallelism() - 2)), t0 = Date.now(); let next = 0;
  console.log(`${jobs.length} Partien auf ${n} Kernen …`);
  await Promise.all(Array.from({ length: n }, () => new Promise((ok, no) => {
    const w = new Worker(__filename), more = () => { if (next < jobs.length) w.postMessage(jobs[next++]); else { w.terminate(); ok(); } };
    w.on("message", x => { res.push(x); more(); }); w.on("error", no); more();
  })));
  res.sort((a, b) => a.players - b.players || a.diff.localeCompare(b.diff) || a.bot.localeCompare(b.bot) || a.zauber.localeCompare(b.zauber) || a.pruefung.localeCompare(b.pruefung) || a.seed - b.seed);
  if (levels) reportLevels(res, levels, bots); else report(res, counts, diffs, bots);
  if (o.json) fs.writeFileSync(o.json, JSON.stringify(res));
  console.log(`\nFertig nach ${Math.round((Date.now() - t0) / 1000)} s.`);
}
if (!isMainThread) parentPort.on("message", job => parentPort.postMessage(play(job)));
else if (require.main === module) main();
module.exports = { play, pickLevels, BOTS };
