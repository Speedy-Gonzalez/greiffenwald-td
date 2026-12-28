"use strict";
// Rechnen zwei Simulationen mit denselben Aktionen bitgenau gleich? Dauert am längsten, deshalb läuft jede Spielerzahl in einem eigenen Thread
const { Worker, isMainThread, workerData } = require("node:worker_threads");
const test = require("node:test"), assert = require("node:assert"), { createSim, SPELLS } = require("../sim.js");
function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; }

// Mehrere Spieler bauen zufällig im eigenen Gebiet; liefert die angenommene Aktion
function bot(sim, r) {
  const S = sim.S, land = sim.map.land, n = S.players.length, p = Math.floor(r() * n), roll = r(); let by = p, cmd;
  if (S.wave && r() < 0.1) {                    // Zauber und Stimmen
    const c = S.creeps[Math.floor(r() * S.creeps.length)], o = r() < 0.5 && S.towers.length ? S.towers[0] : c;
    cmd = S.vote && r() < 0.5 ? { c: "vote", k: Math.floor(r() * 3) } : SPELLS[S.players[p].spell].aim ? o && { c: "cast", x: Math.max(0, Math.round(o.x)), y: Math.max(0, Math.round(o.y)) } : { c: "cast" };
    if (!cmd) return null;
  } else if (roll < 0.55) {
    const x = 1 + Math.floor(r() * (land[0].length - 2)), y = 1 + Math.floor(r() * (land.length - 2)); if (x % 2 && r() < 0.9) return null;
    by = S.players[sim.zoneOf(x, y)] ? sim.zoneOf(x, y) : p; cmd = { c: "build", t: ["pfeil", "klinge", "kanone", "frost", "gift", "blitz", "trommel", "chaos"][Math.floor(r() * 8)], x, y };
  } else if (roll < 0.6) cmd = { c: "send", to: Math.floor(r() * n), gold: Math.floor(r() * 40), wood: r() < 0.1 ? 1 : 0 };
  else if (S.towers.length) { const t = S.towers[Math.floor(r() * S.towers.length)]; by = t.owner; cmd = r() < 0.95 ? { c: "up", id: t.id } : r() < 0.7 ? { c: "sell", id: t.id } : { c: "aim", id: t.id, aim: "strong" }; }
  else return null;
  return sim.apply(by, cmd) ? null : [by, cmd];
}

function check(n) {
  const a = createSim(), b = createSim(), r = rng(11 + n); const opts = { spells: Array.from({ length: n }, (_, p) => Object.keys(SPELLS)[p % 4]), seed: 99 + n }, casts = {}; let trials = 0;
  a.reset("leicht", n, opts); b.reset("leicht", n, opts);
  a.S.lives = b.S.lives = 1e6;                // damit alle Wellen laufen
  if (n > 4) for (const s of [a, b]) { s.S.wave = 20; for (const q of s.S.players) { q.gold = 4000; q.wood = 5; } }   // große Runden rechnen lange: nur die letzten, vollsten Wellen
  let c = null, restored = 0;
  for (let i = 0; i < 60 * 60 * 60 && !a.S.over; i++) {
    if (i % 12 === 0) { const x = bot(a, r); if (x) { if (x[1].c === "cast") casts[a.S.players[x[0]].spell] = 1; trials = Math.max(trials, a.S.trials.length); assert.equal(b.apply(...x), null); if (c) assert.equal(c.apply(...x), null); } }
    if (i % 3001 === 1500) { c = createSim(); c.restore(JSON.parse(JSON.stringify(a.snapshot()))); if (a.S.creeps.length && a.S.shots.length) restored++; }
    a.step(); b.step(); if (c) c.step();
    if (i % 60 === 0) { assert.equal(b.hash(), a.hash(), `Takt ${i}`); if (c) assert.equal(c.hash(), a.hash(), `nach Übertragung, Takt ${i}`); }
  }
  assert.equal(Object.keys(casts).length, Math.min(n, 4)); assert.ok(n > 4 || trials); assert.deepEqual(a.S.trials, []);
  assert.equal(a.S.wave, 30); assert.ok(a.S.over && a.S.won); assert.ok(restored > (n > 4 ? 1 : 3));
  assert.equal(a.apply(0, { c: "endless" }), null); assert.equal(a.S.over, false);
}

if (!isMainThread) check(workerData);
else test.describe("Gleichlauf", { concurrency: true }, () => { for (const n of [2, 3, 4, 7, 12]) test(`Gleichlauf bis Welle 30 mit ${n} Spielern, auch nach Übertragen des Stands mitten in der Welle`, () =>
  new Promise((ok, no) => { const w = new Worker(__filename, { workerData: n }); w.on("error", no); w.on("exit", code => code ? no(new Error("Abbruch " + code)) : ok()); })) });
