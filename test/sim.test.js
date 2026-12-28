"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const { createSim, TOWERS, TYPES, MAPS, MAP_VERSION, validSave, SPECS, FORMS, waveInfo, escortInfo, mapFor, livesFor, quorum, DIFFS, MAX_PLAYERS } = require("../sim.js"), H = 14;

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
