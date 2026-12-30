"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const { createSim, TOWERS, TYPES, MAPS, LEVELS, MAP_VERSION, validSave, SPECS, FORMS, waveInfo, escortInfo, mapFor, livesFor, quorum, DIFFS, MAX_PLAYERS, SPELLS, SPELL_CD, TRIALS, meteorDmg, rainGold } = require("../sim.js"), H = 14;

// Reproduzierbarer Zufall für die Testspieler
function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; }
// Labyrinth aus senkrechten Wänden mit wechselnden Lücken
const MAZE = [];
for (let i = 0; i < 9; i++) for (let j = 1; j < H - 1; j++) { const x = 3 + i * 2, y = i % 2 ? H - 1 - j : j; if (j < H - 2) MAZE.push([x, y]); }

// sim.js mit Karte, Gegnerstärke und Turmwerten der ersten Fassung, für den Vergleich mit dem Original
function onOldMap() {
  let src = fs.readFileSync(path.join(__dirname, "../sim.js"), "utf8");
  const put = (re, to) => { assert.equal(src.split(re).length, 2, String(re)); src = src.replace(re, () => to); };
  put(/const SOLO_POINTS = .*;/, "const SOLO_POINTS = [[0, 2], [22, 2], [3, 11], [25, 11]];");
  put(/const SOLO_LAND = \[[^\]]*\];/, 'const SOLO_LAND = Array(14).fill(".".repeat(26));');
  put(/const SOLO_HP = .*;/, "const SOLO_HP = 1;");
  // Turmwerte der ersten Fassung
  put(/(?<=name: "Pfeilturm", gold: 15, dmg: )10/, "9"); put(/(?<=dmg: 7, dot: )7/, "9"); put(/(?<=name: "Chaosobelisk", gold: )130/, "150");
  const m = {}; new Function("module", src)(m); return m.exports.createSim();
}

// Die Logik der ersten Fassung, direkt aus der gesicherten Datei
function original() {
  const src = fs.readFileSync(path.join(__dirname, "../index.original.html"), "utf8");
  let code = src.slice(src.indexOf("/* ============================ Spieldaten"), src.indexOf("/* ============================ Speichern"));
  // Bewusste Abweichung: Bei gleich langen Wegen folgt sim.js dem gemalten Pfad. Diese eine Regel bekommt auch das Original.
  const swap = (a, b) => { assert.equal(code.split(a).length, 2, a); code = code.replace(a, () => b); };
  const stepOf = s => { const i = s.indexOf("function stepFrom"); return s.slice(i, s.indexOf("function route", i)); };
  swap(stepOf(code), stepOf(fs.readFileSync(path.join(__dirname, "../sim.js"), "utf8")).replace("DIAG", "Math.SQRT2"));
  swap("stepFrom(p[0], p[1], fs[i])", "stepFrom(p[0], p[1], fs[i], POINTS[i], POINTS[i + 1])");
  swap("stepFrom(tx, ty, fields[c.leg])", "stepFrom(tx, ty, fields[c.leg], POINTS[c.leg], POINTS[c.leg + 1])");
  return new Function(`"use strict"; let shake, wound, over = null; const say = () => {}, banner = say, beep = say, save = say, finish = w => { S.over = true; over = w; }, SKIN = new Proxy({}, { get: () => [0, {}] });
    ${code}; return { get S() { return S; }, start(d) { S = newState(d); repath(); }, build, upgrade, sell, callWave, step, get won() { return over; } };`)();
}

for (const diff of ["leicht", "normal", "schwer"]) test(`Einzelspieler rechnet wie das Original (${diff})`, { skip: !fs.existsSync(path.join(__dirname, "../index.original.html")) }, () => {
  const a = original(), b = onOldMap(), r = rng(5); a.start(diff); b.reset(diff);
  if (diff !== "leicht") a.S.lives = b.S.lives = 1e6;    // damit alle Wellen verglichen werden; „leicht“ prüft die Niederlage
  if (diff === "schwer") { a.S.gold = b.S.players[0].gold = 40000; a.S.wood = b.S.players[0].wood = 200; }   // und mit vollen Ausbaustufen
  let spot = 0, wave = -1, ups = 0;
  for (let i = 0; i < 60 * 60 * 60 && !b.S.over; i++) {
    if (i % 30 === 0) {
      const gold = b.S.players[0].gold, type = TYPES[Math.floor(r() * 9)];
      if (spot < MAZE.length && r() < 0.7) { const [x, y] = MAZE[spot], e = a.build(type, x, y); assert.equal(b.apply(0, { c: "build", t: type, x, y }), e); if (!e) spot++; else if (!/Gold|Holz/.test(e)) spot++; }
      else if (b.S.towers.length) { const k = Math.floor(r() * b.S.towers.length), e = a.upgrade(a.S.towers[k]); assert.equal(b.apply(0, { c: "up", id: b.S.towers[k].id }), e); if (!e) ups++; }
      if (r() < 0.01 && b.S.towers.length) { const k = Math.floor(r() * b.S.towers.length); a.sell(a.S.towers[k]); b.apply(0, { c: "sell", id: b.S.towers[k].id }); }
      if (r() < 0.02) { a.callWave(); b.apply(0, { c: "ready", v: true }); }
    }
    a.step(1 / 60); b.step();
    if (b.S.wave !== wave || i % 600 === 0 || b.S.over) {
      wave = b.S.wave; const q = b.S.players[0];
      assert.deepEqual([q.gold, q.wood, b.S.lives, b.S.wave, b.S.kills, b.S.creeps.length, b.S.over], [a.S.gold, a.S.wood, a.S.lives, a.S.wave, a.S.kills, a.S.creeps.length, a.S.over], `Takt ${i}`);
      b.S.creeps.forEach((c, k) => { assert.ok(Math.abs(c.hp - a.S.creeps[k].hp) < 1e-6 * c.max); assert.ok(Math.abs(c.x - a.S.creeps[k].x) < 1e-6); });
    }
  }
  console.log(`  ${diff}: Welle ${b.S.wave}, ${b.S.kills} Kills, ${b.S.towers.length} Türme, ${ups} Ausbauten, ${b.S.over ? (b.S.won ? "Sieg" : "Niederlage") : "läuft"}`);
  assert.ok(b.S.over && (diff === "leicht" ? !b.S.won : b.S.won && b.S.wave === 30));
});

for (const n of Object.keys(MAPS).map(Number)) test(`Karte ${n}: Plan, Gebiete und Wege`, () => {
  const { land, lanes, zones } = MAPS[n], W = land[0].length, H = land.length, s = createSim(); s.reset("normal", n);
  const rivers = l => l.match(/[~=]+/g).length, end = String(lanes[0].points.at(-1));
  for (const l of land) { assert.equal(l.length, W); assert.match(l, /^[.~=otr]+$/); assert.equal(rivers(l), rivers(land[0])); }
  assert.deepEqual(lanes.map(l => l.owner), Array.from({ length: n > 1 ? 2 * n : 1 }, (_, i) => i >> 1));
  lanes.forEach(({ points }, k) => {
    assert.equal(String(points.at(-1)), end); for (const [x, y] of points) assert.equal(land[y][x], ".");
    // Ohne Türme folgt der Weg dem gemalten Pfad
    let leg = -1;
    for (const [x, y] of s.route(s.fields, k)) {
      if (leg < points.length - 2 && x === points[leg + 1][0] && y === points[leg + 1][1]) leg++;
      const [ax, ay] = points[leg], [bx, by] = points[leg + 1], dx = bx - ax, dy = by - ay;
      assert.ok(!s.isSolid(x, y)); assert.ok(Math.abs((x - ax) * dy - (y - ay) * dx) / Math.sqrt(dx * dx + dy * dy) <= (x === W - 2 ? 0.75 : 0.5), `Bahn ${k}, Feld ${x},${y}`);   // ins Tor am Rand geht es nur geradeaus
    }
    assert.equal(leg, points.length - 2);
  });
  // Hauptwege und Nebenwege sind für alle ähnlich lang
  const long = s.fields.map((legs, k) => legs.reduce((v, d, i) => { const [x, y] = lanes[k].points[i]; return v + d[y * W + x]; }, 0));
  for (const side of [false, true]) { const l = long.filter((_, k) => lanes[k].side === side); if (n > 1) assert.ok(Math.max(...l) <= Math.min(...l) * 1.35, String(l)); }
  // Kein Feld gehört zwei Spielern, alle haben ähnlich viel Platz, und ums Tor dürfen alle bauen
  if (zones) {
    const free = Array(n).fill(0), [gx, gy] = lanes[0].points.at(-1);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (land[y][x] === "." && s.zoneOf(x, y) >= 0) free[s.zoneOf(x, y)]++;
    assert.ok(Math.max(...free) < Math.min(...free) * 1.6, String(free)); assert.equal(s.zoneOf(gx + 1, gy), -1);
  }
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (zones) assert.ok(zones.filter(z => z.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d)).length <= 1, `${x},${y}`);
    if (land[y][x] !== ".") assert.match(s.apply(0, { c: "build", t: "wall", x, y }), { "~": /Fluss/, "=": /Brücke/, o: /Fels/, t: /Eiche/, r: /Ruine/ }[land[y][x]]);
  }
});

test("Zugang zur Brücke versperrt: Umweg über die nächste, nie durch den Fluss", () => {
  const s = createSim(); s.reset("normal"); s.S.players[0].gold = 1e5;
  for (const [x, y] of [[10, 1], [10, 2], [10, 3], [9, 4], [10, 4], [11, 4]]) assert.equal(s.apply(0, { c: "build", t: "wall", x, y }), null);
  const r = s.route(s.fields).map(p => p.join()), leg = r.slice(0, r.indexOf("21,2")); assert.ok(!leg.includes("11,2")); assert.ok(leg.some(p => p === "12,6" || p === "12,7"));
});

test("Spielstand von der alten Karte: Türme werden erstattet", () => {
  const s = createSim(), old = { diff: "normal", gold: 50, wood: 1, lives: 9, wave: 12, endless: false, kills: 99, towers: [["pfeil", 12, 5, 3, 4, 170, "first"], ["wall", 5, 5, 0, 0, 5, "first"]] };
  s.loadData(old); const q = s.S.players[0];
  assert.deepEqual([q.gold, q.wood, s.S.wave, s.S.lives, s.S.towers.length, s.S.timer], [225, 2, 12, 9, 0, 45]);
});

test("Regeln", () => {
  const s = createSim(); s.reset("normal", 3);
  const b = (p, t, x, y) => s.apply(p, { c: "build", t, x, y });
  assert.equal(b(0, "pfeil", 5, 5), null);
  assert.match(b(0, "pfeil", 5, 5), /belegt/); assert.match(b(1, "pfeil", 6, 6), /Mitspieler/); assert.match(b(0, "pfeil", 20, 35), /Mitspieler/);
  const t = s.S.towers[0];
  for (const c of ["up", "sell", "aim"]) assert.match(s.apply(1, { c, id: t.id, aim: "near" }), /Mitspieler/);
  assert.deepEqual(s.S.players.map(q => q.gold), [180, 195, 195]);
  assert.match(b(0, "chaos", 7, 6), /Holz/);
  s.S.players[0].gold = 1000;
  assert.match(b(0, "wall", 1, 4), /blockiert/);                   // einziger Ausgang des Portals
  assert.equal(b(0, "wall", 34, 21), null); assert.equal(b(1, "wall", 36, 21), null);   // ums Tor bauen alle
  // Bereitschaft: Die Mehrheit genügt
  s.apply(0, { c: "ready", v: true }); assert.equal(s.S.wave, 0); s.apply(1, { c: "ready", v: true }); assert.equal(s.S.wave, 1); assert.ok(s.S.players.every(q => !q.ready));
  // Ausscheiden: Geld wird vollständig verteilt, Türme und Gebiet gehören allen
  const sum = () => s.S.players.reduce((n, q) => n + q.gold, 0), before = sum();
  s.apply(-1, { c: "gone", p: 0 }); assert.equal(sum(), before); assert.equal(s.S.players[0].gold, 0);
  assert.equal(s.apply(1, { c: "sell", id: s.S.towers.find(q => q.owner === -1).id }), null); assert.equal(b(1, "pfeil", 11, 8), null);
  assert.match(b(0, "pfeil", 12, 5), /nicht mehr/);
});

test("Mehrheit zählt nur Anwesende; geht jemand, kann das reichen", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 11, 12].map(quorum), [1, 2, 2, 3, 3, 6, 7]);
  for (const n of [2, 5, 12]) { const s = createSim(); s.reset("normal", n); for (let p = 0; p < n; p++) { assert.equal(s.S.wave, 0, `${p} von ${n}`); s.apply(p, { c: "ready", v: true }); if (p + 1 === quorum(n)) { assert.equal(s.S.wave, 1); break; } } }
  const s = createSim(); s.reset("normal", 4); s.apply(0, { c: "ready", v: true }); s.apply(1, { c: "ready", v: true }); assert.equal(s.S.wave, 0);
  s.apply(-1, { c: "here", p: 3, v: false }); assert.equal(s.S.wave, 1);
});

test("1 bis 12 Spieler: passende Karte, Wellen nur für besetzte Plätze, freies Land für alle, Leben wachsen mit", () => {
  assert.equal(MAX_PLAYERS, 12); let before = 0;
  for (let n = 1; n <= MAX_PLAYERS; n++) {
    const s = createSim(); s.reset("normal", n); const { S } = s;
    assert.equal(S.map, n < 5 ? n : n < 9 ? 8 : 12); assert.equal(S.map, mapFor(n)); assert.equal(S.players.length, n);
    assert.equal(S.lives, livesFor("normal", n)); assert.ok(S.lives > before); before = S.lives;
    for (let p = 0; p < quorum(n); p++) s.apply(p, { c: "ready", v: true });
    assert.deepEqual([...new Set(S.spawn.map(j => MAPS[S.map].lanes[j.lane].owner))], Array.from({ length: n }, (_, i) => i));
    assert.equal(S.spawn.length, n > 1 ? 2 * n : 1);
    for (const p of n > 4 ? [0, n - 1] : []) for (let k = 0; k < S.map; k++) {      // Bauen im Gebiet von Platz k
      const [x0, y0, x1, y1] = MAPS[S.map].zones[k][0]; let spot = null;
      for (let y = y0; y <= y1 && !spot; y++) for (let x = x0; x <= x1 && !spot; x++) if (MAPS[S.map].land[y][x] === "." && !S.grid[y * MAPS[S.map].land[0].length + x] && !/Rune|Wald/.test(s.checkBuild(k < n ? k : p, "wall", x, y).err)) spot = { x, y };
      const err = s.checkBuild(p, "wall", spot.x, spot.y).err;
      if (k === p || k >= n) assert.equal(err, null, `${n}: ${p} bei ${k}`); else assert.match(err, /Mitspieler/);
    }
    const o = createSim(); o.restore(JSON.parse(JSON.stringify(s.snapshot()))); assert.equal(o.hash(), s.hash()); assert.equal(o.lanes.length, s.lanes.length);
  }
  assert.deepEqual([2, 1].map(n => livesFor("schwer", n)), [15, DIFFS.schwer.lives]);
});

test("Ressourcen schicken", () => {
  const s = createSim(); s.reset("normal", 2); const [a, b] = s.S.players, send = (p, to, gold, wood) => s.apply(p, { c: "send", to, gold, wood });
  a.wood = 1; assert.equal(send(0, 1, 100, 1), null); assert.deepEqual([a.gold, a.wood, b.gold, b.wood], [95, 0, 295, 1]);
  assert.match(send(0, 1, 96, 0), /Gold/); assert.match(send(0, 1, 0, 1), /Holz/); assert.match(send(0, 1, 0, 0), /Wähle/); assert.match(send(0, 1, -5, 10), /Wähle/);
  assert.match(send(0, 0, 5, 0), /nicht mehr dabei/); assert.match(send(0, 3, 5, 0), /nicht mehr dabei/);
  s.apply(-1, { c: "gone", p: 1 }); assert.match(send(0, 1, 5, 0), /nicht mehr dabei/);
});

test("Jeder bekommt gleich große Wellen an zwei Portalen; Kopfgeld geht an den Schützen", () => {
  const got = [], s = createSim({ killed(c, who) { got.push([c.lane, who]); } }); s.reset("normal", 4); s.S.wave = 2;
  for (let p = 0; p < 4; p++) s.apply(p, { c: "ready", v: true });
  const n = s.S.spawn.map(j => j.left); for (let k = 0; k < 8; k++) assert.equal(n[k], n[k % 2]); assert.ok(n[1] < n[0]);
  s.step(); assert.deepEqual(s.S.creeps.map(c => c.lane), [0, 1, 2, 3, 4, 5, 6, 7]); assert.deepEqual(s.S.creeps.slice(0, 2).map(c => c.name), ["Wegelagerer", "Graupelzwölfe"]);
  for (const c of s.S.creeps) assert.ok(Math.hypot(c.x - MAPS[4].lanes[c.lane].points[0][0], c.y - MAPS[4].lanes[c.lane].points[0][1]) < 0.1);
  // Spieler 2 erledigt einen Gegner von Spieler 0
  const c = s.S.creeps[0]; c.hp = 1; c.dots = 100; c.dotT = 1; c.dotSrc = { owner: 2, kills: 0 }; const before = s.S.players.map(q => q.gold);
  s.step(); assert.deepEqual(got, [[0, 2]]); assert.deepEqual(s.S.players.map((q, i) => q.gold - before[i]), [0, 0, c.gold, 0]);
});

test("Boss: Holz bekommt, wessen Welle es ist", () => {
  const s = createSim(); s.reset("normal", 2); s.S.wave = 4; for (let p = 0; p < 2; p++) s.apply(p, { c: "ready", v: true });
  assert.deepEqual(s.S.spawn.map(j => j.w.boss), [true, false, true, false]); s.step();
  const c = s.S.creeps.find(k => k.lane === 2); c.hp = 1; c.dots = 100; c.dotT = 1; c.dotSrc = { owner: 0, kills: 0 }; s.step(); assert.deepEqual(s.S.players.map(q => q.wood), [0, MAPS[2].wood]);
});

test("Begleitwellen: schon bekannt, kein Boss, ab Welle 3 andere Rüstung", () => {
  for (let n = 1; n <= 30; n++) { const a = waveInfo(n), b = escortInfo(n); assert.ok(!b.boss); if (n > 2) { assert.notEqual(a.armor, b.armor, `Welle ${n}`); assert.ok(Array.from({ length: n - 1 }, (_, i) => waveInfo(i + 1).name).includes(b.name), `Welle ${n}`); } }
});

test("Spezialisierungen: nur im Koop, nur auf höchster Stufe, einmalig", () => {
  const s = createSim(); s.reset("normal", 2); const q = s.S.players[0]; q.gold = 1e6; q.wood = 100;
  const spots = []; for (let y = 2; y < 8; y += 2) for (let x = 2; x < 13; x++) if (MAPS[2].land[y][x] === "." && y !== 4) spots.push([x, y]);
  Object.keys(SPECS).forEach((type, i) => { for (const k of [0, 1]) {
    const [x, y] = spots.splice(0, 1)[0]; assert.equal(s.apply(0, { c: "build", t: type, x, y }), null, `${type} ${x},${y}`);
    const t = s.S.towers.at(-1), spec = () => s.apply(0, { c: "spec", id: t.id, k });
    assert.match(spec(), /höchste Stufe/); for (let u = 0; u < 3; u++) assert.equal(s.apply(0, { c: "up", id: t.id }), null);
    assert.match(s.apply(1, { c: "spec", id: t.id, k }), /Mitspieler/); const w = q.wood; assert.equal(spec(), null); assert.equal(q.wood, w - 1); assert.match(spec(), /höchste Stufe/);
    assert.notDeepEqual(FORMS[type][k], TOWERS[type]);
  } });
  // Mit allen Spezialisierungen im Einsatz bleibt ein übertragener Stand im Gleichlauf
  s.S.lives = 1e6; s.S.wave = 6; for (let p = 0; p < 2; p++) s.apply(p, { c: "ready", v: true });
  for (let i = 0; i < 1500; i++) s.step(); const o = createSim(); o.restore(JSON.parse(JSON.stringify(s.snapshot()))); assert.equal(o.hash(), s.hash());
  for (let i = 0; i < 3000; i++) { s.step(); o.step(); } assert.equal(o.hash(), s.hash()); assert.ok(s.S.kills > 0);
  const a = createSim(); a.reset("normal"); a.S.players[0].gold = 1e6; a.S.players[0].wood = 9; a.apply(0, { c: "build", t: "pfeil", x: 4, y: 4 });
  const id = a.S.towers[0].id; for (let u = 0; u < 3; u++) a.apply(0, { c: "up", id }); assert.match(a.apply(0, { c: "spec", id, k: 0 }), /nur im Koop/);
});

/* ---- Zauber und Prüfungen ---- */
const ready = (s, v = true) => s.S.players.forEach((q, p) => { if (q.here && !q.gone && !s.S.spawn) s.apply(p, { c: "ready", v }); });
const copy = s => { const o = createSim(); o.restore(JSON.parse(JSON.stringify(s.snapshot()))); return o; };
const inStep = (s, n = 600) => { const o = copy(s); assert.equal(o.hash(), s.hash()); for (let i = 0; i < n; i++) { s.step(); o.step(); } assert.equal(o.hash(), s.hash()); };
// Stellt Gegner der laufenden Welle an feste Orte
function wave(n, spells, at, players = spells.length) {
  const s = createSim(); s.reset("normal", players, { spells }); s.S.wave = n - 1; ready(s); s.step(); s.S.lives = 1e6;
  s.S.creeps.forEach((c, i) => { if (at[i]) [c.x, c.y] = at[i]; }); return s;
}

test("Zauber: Regeln, Abklingzeit in Spielzeit, ungültige Ziele, Ausgeschiedene", () => {
  const s = createSim(); s.reset("normal", 3, { spells: ["meteor", "gold", undefined] });
  assert.deepEqual(s.S.players.map(q => q.spell), ["meteor", "gold", "frost"]);
  const cast = (p, x, y) => s.apply(p, { c: "cast", x, y });
  assert.match(cast(0, 5, 5), /ersten Welle/); ready(s); s.S.lives = 1e6;
  assert.match(cast(0), /ungültig/); assert.match(cast(0, 71, 5), /ungültig/); assert.match(cast(0, 5, 45), /ungültig/); assert.match(cast(1, 5, 5), /ungültig/);
  assert.equal(cast(0, 60, 5), null, "auch im Gebiet eines Mitspielers"); assert.match(cast(0, 60, 5), /erst in 90 s/);
  for (let i = 0; i < SPELL_CD * 60 - 5; i++) s.step(); assert.match(cast(0, 5, 5), /erst in 1 s/); for (let i = 0; i < 10; i++) s.step(); assert.equal(cast(0, 5, 5), null);
  s.apply(-1, { c: "gone", p: 2 }); assert.match(cast(2, 5, 5), /nicht mehr/);
  const a = createSim(); a.reset("normal", 1, { spells: ["meteor"] }); a.apply(0, { c: "ready", v: true }); assert.match(a.apply(0, { c: "cast", x: 5, y: 5 }), /nur im Koop/);
});

test("Frostschlag: bremst alle im Umkreis, Bosse halb, unabhängig von Frosttürmen", () => {
  const s = wave(5, ["frost", "frost"], [[10, 10], [11, 10], [40, 10]]), [boss, small, far] = s.S.creeps; assert.ok(boss.boss && !small.boss);
  for (const c of [boss, small, far]) { c.fly = true; c.leg = 0; } small.immune = true;
  assert.equal(s.apply(1, { c: "cast", x: 10, y: 10 }), null);
  const moved = c => { const { x, y } = c; s.step(); return Math.hypot(c.x - x, c.y - y) * 60 / c.speed; };
  const at = [boss, small, far].map(c => [c.x, c.y]); s.step(); [boss, small, far].forEach((c, i) => { const v = Math.hypot(c.x - at[i][0], c.y - at[i][1]) * 60 / c.speed; assert.ok(Math.abs(v - [0.7, 0.4, 1][i]) < 1e-6, `${i}: ${v}`); });
  small.slow = 0.3; small.slowT = 2; assert.ok(Math.abs(moved(small) - 0.4) < 1e-6);        // der Turm schwächt ihn nicht ab
  for (let i = 0; i < 60 * SPELLS.frost.time; i++) { small.slowT = 2; s.step(); } assert.ok(Math.abs(moved(small) - 0.7) < 1e-6);   // und verlängert ihn nicht
});

test("Meteor: Schaden an Boden und Luft, wächst mit der Welle, Kopfgeld und Holz gehen an den Besitzer der Welle", () => {
  const s = wave(5, ["meteor", "meteor"], [[10, 10], [11, 10], [40, 10]]), [boss, small, far] = s.S.creeps, before = s.S.players.map(q => ({ ...q })), dmg = meteorDmg(5); small.fly = true; small.hp = 1; far.hp = 1;
  const hp = boss.hp; assert.equal(s.apply(1, { c: "cast", x: 10, y: 10 }), null);
  assert.ok(Math.abs(hp - boss.hp - dmg) < 1e-6); assert.ok(small.dead && !far.dead);
  assert.equal(s.S.players[0].gold, before[0].gold + small.gold); assert.equal(s.S.players[1].gold, before[1].gold);
  inStep(s); boss.hp = 1; s.S.players[0].cool = 0; const wood = s.S.players[0].wood; [boss.x, boss.y] = [10, 10];
  assert.equal(s.apply(0, { c: "cast", x: 10, y: 10 }), null); assert.equal(s.S.players[0].wood, wood + MAPS[2].wood);
  for (let n = 1; n < 40; n++) { assert.ok(meteorDmg(n) < meteorDmg(n + 1)); assert.ok(rainGold(n, 2) <= rainGold(n + 1, 2)); }
});

test("Kampfrausch: Türme aller Besitzer schießen schneller, auch nach einem Umbau, und hören wieder auf", () => {
  const s = wave(2, ["rausch", "rausch"], []); for (const q of s.S.players) q.gold = 1e5;
  for (const [p, x, y] of [[0, 23, 6], [1, 37, 6], [0, 5, 25]]) assert.equal(s.apply(p, { c: "build", t: "pfeil", x, y }), null);
  const [a, b, far] = s.S.towers; a.x = 29; b.x = 31;                       // dicht beieinander, zwei Besitzer
  assert.equal(s.apply(0, { c: "cast", x: 30, y: 6 }), null); assert.ok(a.rageT > 0 && b.rageT > 0 && !far.rageT);
  a.x = 23; b.x = 37; assert.equal(s.apply(0, { c: "up", id: a.id }), null); assert.ok(a.rageT > 0); inStep(s, 60 * SPELLS.rausch.time + 5); assert.ok(a.rageT <= 0 && b.rageT <= 0);
});

test("Goldregen: jeder Anwesende bekommt gleich viel", () => {
  const s = wave(8, ["gold", "gold", "gold"], []); s.apply(-1, { c: "gone", p: 2 }); const before = s.S.players.map(q => q.gold);
  assert.equal(s.apply(0, { c: "cast" }), null); assert.deepEqual(s.S.players.map((q, i) => q.gold - before[i]), [rainGold(8, 3), rainGold(8, 3), 0]);
});

// Spielt ohne Türme; fast: Wellen sofort rufen, clear: alle Gegner verschwinden
const clear = s => { for (const c of s.S.creeps) c.hp = 0; for (const c of [...s.S.creeps]) if (!c.dead) { c.dots = 1e9; c.dotT = 1; } s.step(); };
function toBoss(n, players, seed, hooks) { const s = createSim(hooks); s.reset("normal", players, { seed }); s.S.lives = 1e6; s.S.wave = n - 1; ready(s); return s; }
const spawnAll = s => { while (s.S.spawn) s.step(); };

test("Abstimmung: nur zu den Bosswellen 5 bis 25 im Koop, änderbar, Gleichstand und Getrennte", () => {
  for (let n = 1; n <= 30; n++) assert.equal(!!toBoss(n, 2, 3).S.vote, n % 5 === 0 && n < 30, `Welle ${n}`);
  assert.equal(toBoss(5, 1, 3).S.vote, null); const e = createSim(); e.reset("normal", 2); e.S.endless = true; e.S.wave = 34; ready(e); assert.equal(e.S.vote, null);
  const run = (votes, before = () => {}) => { const s = toBoss(5, 4, 3); votes.forEach((k, p) => { if (k !== null) assert.equal(s.apply(p, { c: "vote", k }), null); }); before(s); const { offer } = s.S.vote; spawnAll(s); ready(s); assert.equal(s.S.wave, 6); assert.equal(s.S.vote, null); assert.match(s.apply(0, { c: "vote", k: 1 }), /nicht abgestimmt/); return s.S.trials.length ? offer.indexOf(s.S.trials[0].k) + 1 : 0; };
  assert.equal(run([null, null, null, null]), 0); assert.equal(run([1, null, null, null]), 1); assert.equal(run([2, 2, 1, 0]), 2); assert.equal(run([1, 1, 2, 2]), 0); assert.equal(run([1, 1, 0, 0]), 0); assert.equal(run([0, 0, 0, 1]), 0);
  assert.equal(run([1, 1, 2, 2], s => s.apply(0, { c: "vote", k: 2 })), 2);                       // umentschieden
  assert.equal(run([1, 1, 2, 2], s => s.apply(-1, { c: "here", p: 0, v: false })), 2); assert.equal(run([1, 1, 2, 2], s => s.apply(-1, { c: "gone", p: 3 })), 1);
});

test("Angebotene Prüfungen: zwei verschiedene, hängen nur von der Zufallszahl ab", () => {
  const seen = new Set();
  for (let seed = 0; seed < 4e9; seed += 123456789) { const { offer } = toBoss(5, 2, seed).S.vote; assert.equal(new Set(offer).size, 2); assert.ok(offer.every(k => TRIALS[k])); assert.deepEqual(toBoss(5, 2, seed).S.vote.offer, offer); seen.add(offer.join()); }
  assert.equal(seen.size, 3);
});

test("Prüfungen gelten genau vier Wellen lang für Haupt- und Begleitwelle", () => {
  for (const k of Object.keys(TRIALS)) {
    const s = createSim(), t = TRIALS[k]; s.reset("normal", 2); s.S.trials = [{ k, from: 6, to: 9 }];
    const plain = createSim(); plain.reset("normal", 2);
    for (const n of [5, 6, 7, 8, 9, 10]) {
      for (const o of [s, plain]) { o.S.wave = n - 1; o.S.spawn = null; ready(o); }
      s.S.spawn.forEach((j, i) => { const p = plain.S.spawn[i], on = n > 5 && n < 10;
        assert.ok(Math.abs(j.w.speed - p.w.speed * (on && t.speed || 1)) < 1e-9); assert.ok(Math.abs(j.w.hp - p.w.hp * (on && t.hp || 1)) <= 1); assert.ok(Math.abs(j.w.gold - p.w.gold * (on && t.gold || 1)) <= 1.2);     // beide Werte sind gerundet
        assert.ok(Math.abs(j.left - p.left * (on && t.count || 1)) <= 1); });
    }
  }
});

test("Große Horde bringt insgesamt etwa 10% mehr Kopfgeld, wie angekündigt", () => {
  for (const players of [2, 4, 8, 12]) {
    const total = trial => { const s = createSim(); s.reset("normal", players); let sum = 0;
      for (let n = 6; n <= 29; n++) { if (n % 5 === 0) continue; s.S.trials = trial ? [{ k: "horde", from: n, to: n }] : []; s.S.wave = n - 1; s.S.spawn = null; ready(s); for (const j of s.S.spawn) sum += j.left * j.w.gold; }
      return sum; };
    const more = total(true) / total(false); assert.ok(more > 1.05 && more < 1.15, `${players} Spieler: ${more}`);
  }
});

test("Belohnung erst, wenn alle vier Wellen überstanden sind, auch wenn sie sich überlappen", () => {
  const paid = []; let seed = 0; while (!toBoss(5, 2, seed).S.vote.offer.includes("eile")) seed += 999999999;
  const s = toBoss(5, 2, seed, { trialDone(k, wood) { paid.push([k, wood, s.S.wave]); } });
  s.apply(0, { c: "vote", k: s.S.vote.offer.indexOf("eile") + 1 }); assert.equal(s.trialAt(6), "eile"); assert.equal(s.trialAt(10), null); assert.equal(copy(s).hash(), s.hash());
  spawnAll(s); clear(s); const wood = s.S.players.map(q => q.wood);
  for (let n = 6; n <= 9; n++) { ready(s); assert.equal(s.S.wave, n); spawnAll(s); }              // Wellen 6 bis 9 sind gleichzeitig unterwegs
  assert.equal(s.trialLeft(s.S.trials[0]), 4); ready(s); assert.equal(s.S.wave, 10); spawnAll(s); assert.ok(s.S.vote);
  const only = n => { for (const c of s.S.creeps) if (c.w === n) { c.dots = 1e9; c.dotT = 1; c.regen = 0; } s.step(); };
  for (const n of [9, 7, 6]) only(n); assert.deepEqual(paid, []); assert.equal(s.trialLeft(s.S.trials[0]), 1); inStep(s, 30);
  only(8); assert.deepEqual(paid, [["eile", 1, 10]]); assert.deepEqual(s.S.players.map((q, i) => q.wood - wood[i]), [1, 1]); assert.deepEqual(s.S.trials, []);
});

test("Schnelle Wegprüfung liefert exakt dieselben Wege wie die volle Rechnung", () => {
  for (const n of [1, 2, 3, 4, 5, 12]) {
    const s = createSim(), r = rng(n), W = MAPS[mapFor(n)].land[0].length, H = MAPS[mapFor(n)].land.length; s.reset("normal", n); for (const q of s.S.players) q.gold = 1e6;
    for (let i = 0; i < 900; i++) { const x = Math.floor(r() * W), y = Math.floor(r() * H); s.apply(s.S.players[s.zoneOf(x, y)] ? s.zoneOf(x, y) : 0, { c: "build", t: "wall", x, y }); if (i % 40 === 39 && s.S.towers.length) { const t = s.S.towers[Math.floor(r() * s.S.towers.length)]; s.apply(t.owner, { c: "sell", id: t.id }); } }
    const o = createSim(); o.restore(s.snapshot()); assert.ok(s.S.towers.length > 60); assert.deepEqual(s.fields, o.fields);
    // Vorschau: Verbot und neue Weglänge stimmen mit der vollen Rechnung überein, bei der das Feld wirklich belegt ist
    const len = q => q.fields.reduce((v, legs, k) => v + legs.reduce((w, d, i) => { const [x, y] = q.lanes[k].points[i]; return w + d[y * W + x]; }, 0), 0), all = s.lanes.map((_, k) => k); let cuts = 0;
    for (let i = 0; i < (n < 5 ? 400 : 40); i++) {
      const x = Math.floor(r() * W), y = Math.floor(r() * H), p = s.S.players[s.zoneOf(x, y)] ? s.zoneOf(x, y) : 0, { err, fields } = s.checkBuild(p, "wall", x, y); if (err && !/blockiert/.test(err)) continue;
      const snap = s.snapshot(); snap.towers = [...snap.towers, { ...snap.towers[0], id: 1e6, x, y }]; o.restore(snap);
      if (err) { cuts++; assert.equal(len(o), Infinity); continue; }
      assert.ok(Math.abs(s.lengthWithout(all, y * W + x) - len(o)) < 1e-6); assert.deepEqual(s.routes(fields), o.routes(o.fields));
    }
    if (n < 5) assert.ok(cuts, `Karte ${n}: kein gesperrter Weg geprüft`);
  }
});

test("Mit jedem Spieler kommen mehr Gegner", () => {
  const all = n => { const s = createSim(); s.reset("normal", n); for (let p = 0; p < n; p++) s.apply(p, { c: "ready", v: true }); return s.S.spawn.reduce((v, j) => v + j.left * j.w.hp, 0); };
  for (let n = 2; n <= MAX_PLAYERS; n++) assert.ok(all(n - 1) < all(n), n);
});

test("Spielstand speichern und laden", () => {
  const s = createSim(); s.reset("schwer"); s.apply(0, { c: "build", t: "pfeil", x: 4, y: 4 });
  const d = JSON.parse(JSON.stringify(s.saveData())), l = createSim(); l.loadData(d); assert.deepEqual(l.saveData(), d);
  assert.ok(validSave(d));
});

test("Spielstand prüfen: ungültige werden erkannt, alte Karten bleiben gültig", () => {
  const tower = ["pfeil", 4, 4, 1, 3, 38, "first"], good = { map: MAP_VERSION, diff: "normal", gold: 50, wood: 1, lives: 9, wave: 12, endless: false, kills: 99, towers: [tower] };
  const swap = (i, v) => ({ towers: [tower.map((o, k) => k === i ? v : o)] });
  assert.ok(validSave(good)); assert.ok(validSave({ ...good, wave: 40, endless: true, towers: [] }));
  for (const map of [undefined, 1]) for (const [x, y] of [[13, 1], [0, 0], [40, 40]]) assert.ok(validSave({ ...good, map, towers: [["pfeil", x, y, 3, 4, 170, "first"]] }));   // Feld heute nicht bebaubar
  for (const d of [null, true, 5, "alt", [], {}]) assert.ok(!validSave(d), JSON.stringify(d));
  for (const diff of [undefined, "alt", "constructor", ["normal"]]) assert.ok(!validSave({ ...good, diff }), `diff ${diff}`);
  for (const k of ["gold", "wood", "lives", "wave", "kills"]) for (const v of [undefined, null, NaN, Infinity, -1, 1.5, "5"]) assert.ok(!validSave({ ...good, [k]: v }), `${k} ${v}`);
  for (const o of [{ lives: 0 }, { wave: 1e9 }, { endless: "ja" }, { towers: null }, { towers: {} }, { towers: [null] }, { towers: [tower, tower] },
    swap(0, "burg"), swap(0, "constructor"), swap(3, 4), swap(3, -1), swap(4, "3"), swap(5, null), swap(6, "toString"),
    swap(1, 0), swap(1, 99), swap(1, 4.5), swap(2, -1), swap(2, "4")]) assert.ok(!validSave({ ...good, ...o }), JSON.stringify(o));
  // Fluss, Brücke, Fels, Baum, Ruine und Runen
  const { land, lanes: [{ points }] } = MAPS[1], at = (x, y) => ({ ...good, towers: [["wall", x, y, 0, 0, 5, "first"]] });
  land.forEach((l, y) => [...l].forEach((c, x) => { if (c !== ".") assert.ok(!validSave(at(x, y)), `${c} ${x},${y}`); }));
  for (const [x, y] of points) assert.ok(!validSave(at(x, y)), `Rune ${x},${y}`);
  const s = createSim(); s.reset("normal"); s.S.players[0].gold = 1e5;                       // was gebaut werden darf, muss auch geladen werden
  for (let y = 0; y < land.length; y++) for (let x = 0; x < land[0].length; x++) if (!s.checkBuild(0, "wall", x, y).err) assert.ok(validSave(at(x, y)), `${x},${y}`);
});

/* ---- Level ---- */
const CAMPAIGN = Object.keys(LEVELS);              // Reihenfolge der Kampagne
LEVELS.probe = require("./level.json");            // gibt es nur in den Tests
const inLevel = () => { const s = createSim(); s.reset("normal", 1, { level: "probe" }); return s; };
const call = s => assert.equal(s.apply(0, { c: "ready", v: true }), null), run = (s, stop) => { for (let i = 0; i < 60 * 600 && !stop(); i++) s.step(); assert.ok(stop(), "hängt fest"); };

for (const id of Object.keys(LEVELS)) test(`Level ${id}: Karte, Wellen und Türme`, () => {
  const m = LEVELS[id], { land, lanes, start, waves, towers } = m, W = land[0].length, H = land.length, s = createSim(); s.reset("normal", 1, { level: id });
  assert.ok(isNaN(id)); assert.deepEqual(JSON.parse(JSON.stringify(m)), m, "reine Daten"); assert.ok(Number.isInteger(m.version) && m.hp > 0 && m.gold > 0);
  assert.ok([start.gold, start.wood].every(v => Number.isInteger(v) && v >= 0) && start.lives > 0); assert.ok(towers.length && towers.every(t => TYPES.includes(t)));
  assert.ok(Number.isInteger(m.stars.lost) && m.stars.lost >= 0 && m.stars.lost < start.lives - 1); const { goal } = m.stars; assert.equal(Object.keys(goal).length, 1); assert.ok(goal.without ? towers.includes(goal.without) && towers.some(t => t !== goal.without && t !== "wall") : Number.isInteger(goal.towers) && goal.towers > 0);
  assert.ok(waves.length); for (const [kind, strength = 1] of waves) assert.ok(kind >= 1 && kind <= 30 && strength >= 1);
  const rivers = l => (l.match(/[~=]+/g) || []).length;
  for (const l of land) { assert.equal(l.length, W); assert.match(l, /^[.~=otr]+$/); assert.equal(rivers(l), rivers(land[0])); }
  lanes.forEach(({ owner, side, points }, k) => {
    assert.equal(owner, 0); assert.equal(side, false); assert.equal(String(points.at(-1)), String(lanes[0].points.at(-1))); for (const [x, y] of points) assert.equal(land[y][x], ".");
    const way = s.route(s.fields, k); assert.ok(way.length, "Tor nicht erreichbar"); let leg = -1;
    for (const [x, y] of way) {                    // ohne Türme folgt der Weg dem gemalten Pfad
      if (leg < points.length - 2 && x === points[leg + 1][0] && y === points[leg + 1][1]) leg++;
      const [ax, ay] = points[leg], [bx, by] = points[leg + 1], dx = bx - ax, dy = by - ay;
      assert.ok(!s.isSolid(x, y)); assert.ok(Math.abs((x - ax) * dy - (y - ay) * dx) / Math.sqrt(dx * dx + dy * dy) <= (x === W - 2 ? 0.75 : 0.5), `Bahn ${k}, Feld ${x},${y}`);
    }
    assert.equal(leg, points.length - 2);
  });
});

test("Kampagne: Kein Level nimmt einen Turm wieder weg, jedes hat Namen und Geschichte", () => {
  assert.equal(CAMPAIGN.length, 6); assert.deepEqual(CAMPAIGN.map(k => LEVELS[k].chapter), [1, 1, 1, 2, 2, 2]);
  assert.deepEqual(CAMPAIGN.map((k, i) => LEVELS[k].towers.filter(t => !i || !LEVELS[CAMPAIGN[i - 1]].towers.includes(t))), [["pfeil", "wall"], ["klinge"], [], ["kanone"], ["frost"], ["gift"]]); assert.equal(new Set(CAMPAIGN.map(k => LEVELS[k].name)).size, CAMPAIGN.length);
  CAMPAIGN.forEach((k, i) => { assert.ok(LEVELS[k].name && LEVELS[k].text.length > 40, k); if (i) for (const t of LEVELS[CAMPAIGN[i - 1]].towers) assert.ok(LEVELS[k].towers.includes(t), `${k}: ${t} fehlt`); });
});

test("Level: eigene Karte, Startwerte und Wellen, gewonnen nach der letzten, kein Endlosmodus", () => {
  const s = inLevel(), { S } = s; assert.equal(s.map, LEVELS.probe); assert.equal(s.lastWave, 4);
  assert.deepEqual([S.players[0].gold, S.players[0].wood, S.lives], [90, 1, 5]);
  assert.deepEqual([1, 2, 3, 4].map(n => s.wavesAt(n).w.name), ["Waldwichte", "Graupelzwölfe", "Flederratten", "Ogerhäuptling"]); assert.deepEqual([1, 2, 3, 4].map(n => s.wavesAt(n).w.n), [1, 2, 3, 4]);
  assert.equal(s.wavesAt(2).w.hp, Math.round(waveInfo(1, 2).hp * 0.5)); assert.equal(s.wavesAt(4).w.hp, Math.round(waveInfo(3, 5).hp * 0.5)); assert.equal(s.wavesAt(1).escort, null);
  for (let n = 1; n <= 4; n++) {
    call(s); assert.equal(S.wave, n); assert.equal(S.vote, null); assert.equal(S.spawn.length, 1);
    run(s, () => { for (const c of S.creeps) c.hp = Math.min(c.hp, 0); for (const c of [...S.creeps]) { c.dotT = 1; c.dots = 1; } return S.over || S.timer !== null; });      // Gift erledigt alle sofort
  }
  assert.ok(S.over && S.won); assert.equal(S.players[0].wood, 2, "Holz vom Boss");
  assert.match(s.apply(0, { c: "endless" }), /Schluss/); assert.ok(S.over);
});

test("Level: verloren, wenn die Leben aufgebraucht sind", () => {
  const s = inLevel(); call(s); run(s, () => s.S.over); assert.equal(s.S.won, false); assert.equal(s.S.wave, 1); assert.match(s.apply(0, { c: "endless" }), /Sieg/);
});

test("Level: nur erlaubte Türme, Regeln wie allein; danach ist das Schnelle Spiel unverändert", () => {
  const s = inLevel(), me = s.S.players[0]; me.gold = 1e5; me.wood = 99;
  for (const t of TYPES) { const e = s.apply(0, { c: "build", t, x: 6, y: 5 }); if (["pfeil", "wall"].includes(t)) { assert.equal(e, null, t); s.apply(0, { c: "sell", id: s.S.towers[0].id }); } else { assert.match(e, /in diesem Level nicht verfügbar/, t); assert.equal(s.S.towers.length, 0); } }
  assert.equal(s.apply(0, { c: "build", t: "pfeil", x: 6, y: 5 }), null); const { id } = s.S.towers[0]; for (let i = 0; i < 3; i++) assert.equal(s.apply(0, { c: "up", id }), null);
  assert.match(s.apply(0, { c: "spec", id, k: 0 }), /nur im Koop/); assert.match(s.apply(0, { c: "cast", x: 5, y: 5 }), /nur im Koop/);
  assert.throws(() => s.reset("normal", 2, { level: "probe" })); for (const level of ["fehlt", "constructor", "1"]) assert.throws(() => s.reset("normal", 1, { level }));
  s.reset("schwer"); const f = createSim(); f.reset("schwer"); assert.equal(s.hash(), f.hash()); assert.deepEqual(s.snapshot(), f.snapshot()); assert.equal(s.lastWave, 30); assert.equal(s.map, MAPS[1]);
  assert.equal(s.apply(0, { c: "build", t: "klinge", x: 4, y: 4 }), null);
});

// Räumt alle Wellen ab, ohne dass jemand durchkommt
const winAll = s => { while (!s.S.over) { call(s); run(s, () => { for (const c of s.S.creeps) { c.hp = 0; c.dotT = c.dots = 1; } return s.S.over || s.S.timer !== null; }); } assert.ok(s.S.won); };
const goalLevel = goal => { LEVELS.ziel = { ...LEVELS.probe, towers: ["pfeil", "klinge", "wall"], stars: { lost: 1, goal } }; const s = createSim(); s.reset("normal", 1, { level: "ziel" }); s.S.players[0].gold = 1e4; return s; };
const put = (s, t, x, y = 5) => assert.equal(s.apply(0, { c: "build", t, x, y }), null), sellLast = s => assert.equal(s.apply(0, { c: "sell", id: s.S.towers.at(-1).id }), null), again = s => { const d = JSON.parse(JSON.stringify(s.saveData())), l = createSim(); assert.ok(validSave(d)); l.loadData(d); return l; };

test("Sterne: wenige Leben verlieren, geschafft und verfehlt, auch nach dem Laden", () => {
  let s = goalLevel({ towers: 2 }); const leak = n => { call(s); run(s, () => { const gone = s.map.start.lives - s.S.lives; for (const c of s.S.creeps) if (gone >= n) { c.hp = 0; c.dotT = c.dots = 1; } return s.S.timer !== null; }); };
  leak(1); assert.deepEqual([s.S.lives, s.goals()], [4, [true, true]]); const ok = again(s); assert.deepEqual(ok.goals(), [true, true]); winAll(ok); assert.deepEqual(ok.goals(), [true, true]);
  s = goalLevel({ towers: 2 }); leak(2); assert.deepEqual([s.S.lives, s.goals()], [3, [false, true]]); s = again(s); assert.deepEqual(s.goals(), [false, true]); winAll(s); assert.deepEqual(s.goals(), [false, true]);
});

test("Sterne: ohne einen Turm und Höchstzahl, Verkaufen und Laden umgehen das Ziel nicht", () => {
  let s = goalLevel({ without: "klinge" }); put(s, "pfeil", 6); put(s, "wall", 7); assert.deepEqual(again(s).goals(), [true, true]); assert.match(s.apply(0, { c: "build", t: "klinge", x: 6, y: 5 }), /belegt/); assert.equal(s.goals()[1], true, "abgelehnter Bau zählt nicht");
  put(s, "klinge", 7); assert.equal(s.goals()[1], false); sellLast(s); assert.equal(s.goals()[1], false); s = again(s); assert.equal(s.goals()[1], false); const o = createSim(); o.restore(JSON.parse(JSON.stringify(s.snapshot()))); assert.equal(o.goals()[1], false); assert.equal(o.hash(), s.hash()); winAll(s); assert.deepEqual(s.goals(), [true, false]);
  s = goalLevel({ without: "klinge" }); put(s, "pfeil", 6); winAll(s); assert.deepEqual(s.goals(), [true, true]);
  // Höchstens zwei zugleich: Umbauen ist erlaubt, Palisaden zählen nicht
  s = goalLevel({ towers: 2 }); put(s, "pfeil", 5); put(s, "pfeil", 6); put(s, "wall", 7); sellLast(s); sellLast(s); put(s, "pfeil", 6); assert.equal(s.goals()[1], true); const fine = again(s); winAll(fine); assert.deepEqual(fine.goals(), [true, true]);
  put(s, "wall", 7); put(s, "pfeil", 7); assert.equal(s.goals()[1], false); sellLast(s); assert.equal(again(s).goals()[1], false);
  // Stand ohne die Angabe (vor den Sternen) gilt weiter, was dort steht zählt; Unsinn nicht
  const d = goalLevel({ without: "klinge" }); put(d, "klinge", 6); const { missed, ...old } = d.saveData(); assert.equal(missed, true); assert.ok(validSave(old)); const l = createSim(); l.loadData(old); assert.equal(l.goals()[1], false); assert.ok(!validSave({ ...old, missed: "nein" }));
  delete LEVELS.ziel;
});

test("Level: Spielstand laden und übertragen, ungültige werden erkannt, alte Stände des Schnellen Spiels gelten weiter", () => {
  const s = inLevel(); s.apply(0, { c: "build", t: "pfeil", x: 6, y: 5 }); call(s); run(s, () => { for (const c of S(s).creeps) { c.hp = 0; c.dotT = c.dots = 1; } return S(s).timer !== null; });
  const d = JSON.parse(JSON.stringify(s.saveData())); assert.deepEqual([d.level, d.map, d.wave], ["probe", 1, 1]); assert.ok(validSave(d));
  const l = createSim(); l.loadData(d); assert.deepEqual(l.saveData(), d); assert.equal(l.map, LEVELS.probe); assert.equal(l.lastWave, 4); assert.equal(l.S.towers.length, 1);
  call(s); for (let i = 0; i < 200; i++) s.step(); const o = createSim(); o.restore(JSON.parse(JSON.stringify(s.snapshot()))); for (let i = 0; i < 300; i++) { s.step(); o.step(); } assert.equal(o.hash(), s.hash()); assert.ok(s.S.creeps.length);
  for (const x of [{ level: "fehlt" }, { level: "constructor" }, { level: 1 }, { level: null }, { level: ["probe"] }, { wave: 4 }, { endless: true }, { diff: "schwer" }, { towers: [["klinge", 6, 5, 0, 0, 20, "first"]] }, { towers: [["pfeil", 3, 3, 0, 0, 15, "first"]] }, { towers: [["pfeil", 20, 5, 0, 0, 15, "first"]] }])
    assert.ok(!validSave({ ...d, ...x }), JSON.stringify(x));
  const old = { ...d, map: 0, towers: [["klinge", 3, 3, 3, 0, 100, "first"]] }; assert.ok(validSave(old));                  // Karte des Levels geändert: erstatten
  l.loadData(old); assert.deepEqual([l.S.towers.length, l.S.players[0].gold, l.S.players[0].wood, l.S.timer], [0, d.gold + 100, d.wood + 1, 45]);
  // Format der Stände vor den Leveln
  const quick = { map: 2, diff: "leicht", gold: 50, wood: 1, lives: 9, wave: 12, endless: false, kills: 99, towers: [["pfeil", 4, 4, 1, 3, 38, "first"]] };
  assert.ok(validSave(quick)); l.loadData(quick); assert.deepEqual(l.saveData(), quick); assert.equal(l.map, MAPS[1]);
});
const S = s => s.S;
