"use strict";
const test = require("node:test"), assert = require("node:assert"), WebSocket = require("ws");
const { SIM_VERSION, createSim, MAPS } = require("../sim.js"), { startServer } = require("../server.js"), { createNet } = require("../net.js");
globalThis.SIM_VERSION = SIM_VERSION;
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(f, what, ms = 8000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error("Zeit abgelaufen: " + what); await wait(10); } }

// Verbindung mit Verzögerung und Schwankung in beide Richtungen, Reihenfolge bleibt erhalten:
// Timer mit fast gleichem Ziel können vertauscht feuern, deshalb stellt jeder die älteste wartende Nachricht zu
class SlowSocket {
  constructor(url) {
    const ws = this.ws = new WebSocket(url); this.lag = 60; let inAt = 0; const inbox = []; this.outAt = 0; this.outbox = [];
    ws.on("open", () => this.onopen && this.onopen()); ws.on("error", () => {}); ws.on("close", () => this.onclose && this.onclose());
    ws.on("message", m => { inAt = Math.max(inAt, Date.now() + this.lag + Math.random() * 60); inbox.push(m.toString()); setTimeout(() => { const data = inbox.shift(); if (this.onmessage) this.onmessage({ data }); }, inAt - Date.now()); });
  }
  get readyState() { return this.ws.readyState; }
  later(f) { this.outAt = Math.max(this.outAt, Date.now() + this.lag + Math.random() * 60); this.outbox.push(f); setTimeout(() => this.outbox.shift()(), this.outAt - Date.now()); }
  send(s) { this.later(() => { if (this.ws.readyState === 1) this.ws.send(s); }); }
  close() { this.later(() => this.ws.close()); }      // wie im Browser: Was schon abgeschickt ist, kommt vorher noch an
}
globalThis.WebSocket = SlowSocket;

function client(url) {
  const data = new Map(), store = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  const c = { sim: createSim(), errs: [], byes: [], snaps: 0, store };
  c.net = createNet(c.sim, { room() {}, snap() { c.snaps++; }, err(d) { c.errs.push(d.text || d); }, note() {}, cur(d) { c.cur = d; }, ping(d) { c.ping = d; }, bye(t) { c.byes.push(t); }, link() {} }, url, store);
  c.run = setInterval(() => c.net.advance(0.016, c.net.room ? c.net.room.speed : 1), 16);
  c.stop = () => { clearInterval(c.run); c.net.leave(); };
  return c;
}
async function setup(n, opts) {
  const app = startServer({ port: 0, host: "127.0.0.1", ...opts }); await new Promise(r => app.server.once("listening", r));
  const base = `127.0.0.1:${app.server.address().port}`, cs = Array.from({ length: n }, () => client(`ws://${base}/ws`));
  cs[0].net.create("Spieler 0"); await until(() => cs[0].net.room, "Raum");
  const code = cs[0].net.room.code;
  for (let i = 1; i < n; i++) { cs[i].net.join(code.toLowerCase(), "Spieler " + i); await until(() => cs[i].net.room, "Beitritt"); }
  return { app, base, cs, code, room: app.rooms.get(code), end: async () => { cs.forEach(c => c.stop()); await app.close(); } };
}
const go = async ({ cs }) => { cs[0].net.send({ m: "start" }); await until(() => cs.every(c => c.snaps), "Start"); };

// Trennt Spieler i und wartet, bis sein Client c zurück ist. Auf langsamen Rechnern holt ein Client den Stand auch mehrmals: nur vergleichen, nicht abzählen
async function reconnect(room, i, c) {
  const n = c.snaps; room.players[i].ws.terminate(); await until(() => !room.sim.S.players[i].here, "getrennt");
  await until(() => room.sim.S.players[i].here && c.snaps > n, "Rückkehr");
}

test("Vier Spieler bleiben trotz Verzögerung im Gleichlauf", async () => {
  const x = await setup(4), { cs, room } = x;
  cs[1].net.send({ m: "start" }); await until(() => cs[1].errs.length, "Ablehnung"); assert.equal(room.started, false);
  await go(x); assert.equal(room.sim.S.players.length, 4); assert.equal(room.sim.S.map, 4);
  // Alle vier auf dieselbe Kachel: Nur wem das Gebiet gehört, darf bauen
  cs.forEach(c => c.net.cmd({ c: "build", t: "pfeil", x: 6, y: 6 }));
  await until(() => cs.reduce((n, c) => n + c.errs.length, 0) === 4, "drei Ablehnungen"); assert.equal(room.sim.S.towers.length, 1);
  cs.forEach((c, i) => { for (const [x, y] of [[3, 3], [3, 5], [5, 3], [5, 5]]) c.net.cmd({ c: "build", t: "pfeil", x: i % 2 ? 80 - x : x, y: i > 1 ? 50 - y : y }); });
  cs[0].net.cmd({ c: "send", to: 2, gold: 10, wood: 0 }); await until(() => cs[2].sim.S.towers.length === 17 && cs[2].sim.S.players[2].gold === 145, "Türme und Gold angekommen");
  cs.forEach(c => c.net.cmd({ c: "ready", v: true })); await until(() => room.sim.S.wave === 1, "Welle");
  cs[0].net.send({ m: "speed", v: 3 }); await until(() => room.speed === 3, "Tempo");
  await until(() => room.sim.S.kills > 3, "Kills", 15000);
  cs[0].net.send({ m: "pause", v: true }); await until(() => room.paused, "Pause"); await wait(500);
  for (const c of cs) { await until(() => c.net.lag === 0 && c.sim.S.tick === room.sim.S.tick, "Aufholen"); assert.equal(c.sim.hash(), room.sim.hash()); assert.equal(c.net.desyncs, 0); assert.equal(c.snaps, 1); }
  cs[3].net.send({ m: "cur", t: "frost", x: 3, y: 3 }); cs[3].net.send({ m: "ping", x: 2, y: 2 });
  await until(() => cs[0].cur && cs[0].ping && cs[3].ping, "Vorschau"); assert.equal(cs[3].cur, undefined);
  await x.end();
});

test("Zwölf Spieler: der dreizehnte wird abgewiesen, Abbruch und Rückkehr, alle bleiben im Gleichlauf", async () => {
  const x = await setup(12), { cs, room, base, code } = x;
  const extra = client(`ws://${base}/ws`); extra.net.join(code, "Nummer 13"); await until(() => extra.errs.length, "Ablehnung"); assert.match(extra.errs[0], /voll.*12 Spieler/); extra.stop();
  await go(x); assert.equal(room.sim.S.map, 12); assert.equal(room.sim.S.players.length, 12);
  cs.forEach((c, i) => { const [x0, y0, x1] = MAPS[12].zones[i][0]; let n = 0; for (let x = x0; x <= x1 && n < 3; x += 2) if (!c.sim.checkBuild(i, "pfeil", x, y0 + 16).err) { c.net.cmd({ c: "build", t: "pfeil", x, y: y0 + 16 }); n++; } });
  await until(() => room.sim.S.towers.length === 36, "Türme"); assert.deepEqual([...new Set(room.sim.S.towers.map(t => t.owner))].length, 12);
  for (const c of cs.slice(0, 6)) c.net.cmd({ c: "ready", v: true }); await until(() => room.sim.S.players.filter(q => q.ready).length === 6, "sechs bereit"); assert.equal(room.sim.S.wave, 0);
  cs[11].net.cmd({ c: "ready", v: true }); await until(() => room.sim.S.wave === 1, "Mehrheit ruft die Welle");
  cs[0].net.send({ m: "speed", v: 3 }); await reconnect(room, 7, cs[7]); assert.equal(cs[7].net.room.you, 7);
  cs[11].net.leave(); await until(() => room.sim.S.players[11].gone, "verlassen");
  const t = room.sim.S.tick; await until(() => room.sim.S.tick > t + 600, "weitergespielt", 15000);
  cs[0].net.send({ m: "pause", v: true }); await until(() => room.paused, "Pause");
  for (const c of cs.slice(0, 11)) { await until(() => c.net.lag === 0 && c.sim.S.tick === room.sim.S.tick, "Aufholen"); assert.equal(c.sim.hash(), room.sim.hash()); assert.equal(c.net.desyncs, 0); }
  await x.end();
});

test("Nur der Gastgeber pausiert; fällt er aus, kann der nächste fortsetzen", async () => {
  const x = await setup(3), { cs, room } = x; await go(x);
  cs[1].net.send({ m: "pause", v: true }); await until(() => cs[1].errs.length, "Ablehnung"); assert.match(cs[1].errs[0], /Gastgeber/); assert.equal(room.paused, false);
  cs[0].net.send({ m: "pause", v: true }); await until(() => cs[1].net.room.paused, "Pause"); cs[1].net.send({ m: "pause", v: false }); await until(() => cs[1].errs.length === 2, "auch Fortsetzen nicht"); assert.equal(room.paused, true);
  cs[0].store.removeItem("greiffenwald-td-seat"); room.players[0].ws.terminate(); await until(() => cs[1].net.room.host === 1, "neuer Gastgeber"); assert.equal(room.paused, true);
  cs[2].net.send({ m: "pause", v: false }); await until(() => cs[2].errs.length, "Dritter darf nicht");
  cs[1].net.send({ m: "pause", v: false }); await until(() => !cs[2].net.room.paused, "Fortsetzung"); const t = room.sim.S.tick; await until(() => room.sim.S.tick > t + 5, "läuft");
  await x.end();
});

test("Sammelaktion mit vielen Türmen trennt die Verbindung nicht", async () => {
  const x = await setup(1), { cs, room } = x; await go(x); room.sim.S.players[0].gold = 1e5; cs[0].net.send({ m: "sync" }); await wait(300);
  const spots = Array.from({ length: 150 }, (_, i) => [1 + i % 10 * 2, 3 + Math.floor(i / 10) % 5]), free = new Set(spots.filter(([x, y]) => MAPS[1].land[y][x] === ".").map(String)).size;
  for (const [x, y] of spots) cs[0].net.cmd({ c: "build", t: "pfeil", x, y });
  cs[0].net.cmd({ c: "ready", v: true });
  await until(() => room.sim.S.wave === 1, "alle Aktionen angekommen"); assert.ok(free > 35); assert.equal(room.sim.S.towers.length, free); assert.ok(room.players[0].ws); assert.equal(cs[0].snaps, 2);
  await x.end();
});

test("Gastgeber verteilt die Positionen und bleibt Gastgeber", async () => {
  const x = await setup(3), { cs } = x;
  cs[1].net.send({ m: "swap", p: 2 }); await until(() => cs[1].errs.length, "Ablehnung");
  for (const [p, to] of [[0, 0], [0, 3], [-1, 0], ["1", 0], [null, 1], [1]]) cs[0].net.send({ m: "swap", p, to });
  cs[0].net.send({ m: "swap", p: 0, to: 2 }); await until(() => cs[0].net.room.you === 2 && cs[2].net.room.you === 0, "Tausch über zwei Plätze"); cs[0].net.send({ m: "swap", p: 2, to: 0 }); await until(() => cs[0].net.room.you === 0, "zurück");
  cs[0].net.send({ m: "swap", p: 1, to: 0 }); await until(() => cs[0].net.room.you === 1 && cs[1].net.room.you === 0, "Tausch"); assert.equal(cs[0].net.room.host, 1); assert.equal(cs[1].net.room.you, 0); assert.equal(cs[2].net.room.you, 2);
  await go(x); assert.equal(x.room.sim.S.map, 3); cs[1].net.cmd({ c: "build", t: "pfeil", x: 5, y: 5 }); await until(() => x.room.sim.S.towers.length, "Turm links"); assert.equal(x.room.sim.S.towers[0].owner, 0);
  await x.end();
});

test("Zauber: Wahl in der Lobby, wandert beim Tauschen mit, Server prüft Ziel und Abklingzeit, Rückkehr behält sie", async () => {
  const x = await setup(3), { cs, room } = x;
  for (const spell of ["toString", 5, null, ["gold"]]) cs[1].net.send({ m: "spell", spell });
  cs[1].net.send({ m: "spell", spell: "meteor" }); cs[2].net.send({ m: "spell", spell: "gold" });
  await until(() => cs.every(c => c.net.room.players.map(p => p.spell).join() === "frost,meteor,gold"), "alle sehen die Wahl");
  cs[0].net.send({ m: "swap", p: 0, to: 1 }); await until(() => cs[1].net.room.you === 0, "Tausch"); await go(x);
  for (const c of cs) assert.deepEqual(c.sim.S.players.map(q => q.spell), ["meteor", "frost", "gold"]);
  cs[1].net.send({ m: "spell", spell: "gold" }); cs[1].net.cmd({ c: "cast", x: 5, y: 5 }); await until(() => cs[1].errs.length === 1, "vor Welle 1"); assert.equal(room.players[0].spell, "meteor");
  for (const c of cs.slice(0, 2)) c.net.cmd({ c: "ready", v: true }); await until(() => room.sim.S.wave === 1, "Welle");
  cs[1].net.cmd({ c: "cast", x: 96, y: 5 }); await until(() => cs[1].errs.length === 2, "Ziel ungültig"); assert.equal(room.sim.S.players[0].cool, 0);
  cs[1].net.cmd({ c: "cast", x: 60, y: 5 }); await until(() => cs.every(c => c.sim.S.players[0].cool > 0), "gewirkt");
  cs[1].net.cmd({ c: "cast", x: 60, y: 5 }); await until(() => cs[1].errs.length === 3, "Abklingzeit"); assert.match(cs[1].errs[2], /wieder bereit/);
  await reconnect(room, 0, cs[1]); assert.ok(cs[1].sim.S.players[0].cool > 60);
  cs[0].net.send({ m: "pause", v: true }); await until(() => room.paused, "Pause");
  for (const c of cs) { await until(() => c.net.lag === 0 && c.sim.S.tick === room.sim.S.tick, "Aufholen"); assert.equal(c.sim.hash(), room.sim.hash()); assert.equal(c.net.desyncs, 0); }
  await x.end();
});

test("Abstimmung über eine Prüfung: gleiche Auswahl für alle, bleibt nach Rückkehr richtig", async () => {
  const x = await setup(3), { cs, room } = x; await go(x); room.sim.S.wave = 4; room.sim.S.lives = 1e6; cs.forEach(c => c.net.send({ m: "sync" })); await until(() => cs.every(c => c.sim.S.wave === 4), "Abgleich"); for (const c of cs) c.net.desyncs = 0;   // der Eingriff selbst ist eine Abweichung
  for (const c of cs.slice(0, 2)) c.net.cmd({ c: "ready", v: true }); await until(() => cs.every(c => c.sim.S.vote), "Abstimmung");
  const { offer } = room.sim.S.vote; for (const c of cs) assert.deepEqual(c.sim.S.vote.offer, offer);
  cs[0].net.cmd({ c: "vote", k: 1 }); cs[1].net.cmd({ c: "vote", k: 2 }); await until(() => cs.every(c => c.sim.S.players[1].vote === 2), "Stimmen"); cs[1].net.cmd({ c: "vote", k: 1 }); await until(() => cs.every(c => c.sim.S.players[1].vote === 1), "umentschieden");
  await reconnect(room, 2, cs[2]); assert.deepEqual(cs[2].sim.S.players.map(q => q.vote), [1, 1, -1]);
  cs[0].net.send({ m: "speed", v: 3 }); await until(() => !room.sim.S.spawn, "alle Gegner da", 15000); for (const c of cs.slice(0, 2)) c.net.cmd({ c: "ready", v: true });
  await until(() => cs.every(c => c.sim.S.wave === 6), "nächste Welle"); for (const c of cs) assert.deepEqual(c.sim.S.trials, [{ k: offer[0], from: 6, to: 9 }]);
  cs[0].net.send({ m: "pause", v: true }); await until(() => room.paused, "Pause");
  for (const c of cs) { await until(() => c.net.lag === 0 && c.sim.S.tick === room.sim.S.tick, "Aufholen"); assert.equal(c.sim.hash(), room.sim.hash()); assert.equal(c.net.desyncs, 0); }
  await x.end();
});

test("Manipulierter Client wird berichtigt", async () => {
  const x = await setup(2), { cs, room } = x; await go(x); const n = cs[1].snaps;
  cs[1].sim.S.players[1].gold = 99999; cs[1].net.cmd({ c: "build", t: "chaos", x: 5, y: 5 });
  await until(() => cs[1].snaps > n, "Neuabgleich"); assert.equal(cs[1].sim.S.players[1].gold, 195); assert.equal(room.sim.S.towers.length, 0);
  await x.end();
});

test("Abbruch, Rückkehr und Ausscheiden", async () => {
  const x = await setup(3, { graceMs: 4000 }), { cs, room, app, base, code } = x; await go(x);
  cs[1].net.cmd({ c: "build", t: "pfeil", x: 60, y: 6 }); await until(() => room.sim.S.towers.length, "Turm");
  // Verbindung reißt ab: Client kehrt selbst zurück
  await reconnect(room, 1, cs[1]); assert.equal(cs[1].net.room.you, 1);
  const late = client(`ws://${base}/ws`); late.net.join(code, "Spät"); await until(() => late.errs.length, "läuft schon"); late.stop();
  // Gastgeber verschwindet ganz: Rolle wandert, Gold wird verteilt
  const seat = cs[0].store.getItem("greiffenwald-td-seat"); cs[0].store.removeItem("greiffenwald-td-seat"); room.players[0].ws.terminate();
  await until(() => cs[1].net.room.host === 1, "neuer Gastgeber"); await until(() => room.sim.S.players[0].gone, "ausgeschieden");
  assert.equal(room.sim.S.players[1].gold + room.sim.S.players[2].gold, 195 * 3 - 15);
  const back = client(`ws://${base}/ws`); back.store.setItem("greiffenwald-td-seat", seat); back.net.resume(); await until(() => back.byes.length, "verfallen"); back.stop();
  // Bewusst verlassen; der letzte räumt den Raum
  cs[1].net.leave(); await until(() => room.sim.S.players[1].gone && cs[2].sim.S.towers[0].owner === -1, "Türme für alle");
  cs[2].net.leave(); await until(() => !app.rooms.size, "Raum gelöscht");
  await x.end();
});

test("Ohne Spieler steht das Spiel, danach verschwindet der Raum", async () => {
  const x = await setup(1, { graceMs: 700 }); await go(x);
  x.cs[0].store.removeItem("greiffenwald-td-seat"); x.room.players[0].ws.terminate(); await wait(200);
  const t = x.room.sim.S.tick; await wait(200); assert.equal(x.room.sim.S.tick, t);
  await until(() => !x.app.rooms.size, "gelöscht"); await x.end();
});

test("Ende, Lobby, neue Partie", async () => {
  const x = await setup(2), { cs, room } = x; await go(x);
  cs[1].net.send({ m: "again" }); await wait(250); assert.equal(room.started, true);
  room.sim.S.lives = 0; room.sim.S.over = true; cs[0].net.send({ m: "again" }); await until(() => !cs[1].net.room.started, "Lobby");
  cs[0].net.send({ m: "diff", diff: "schwer" }); await until(() => cs[1].net.room.diff === "schwer", "Schwierigkeit");
  cs[0].net.send({ m: "start" }); await until(() => cs[1].sim.S.lives === 15 && cs[1].sim.S.tick > 0, "neue Partie"); await x.end();
});

test("Ungültige Nachrichten und Dateizugriffe", async () => {
  const x = await setup(1); await go(x); const { base, room, app } = x;
  const own = room.players[0].ws, raw = s => own.emit("message", Buffer.from(s), false);
  for (const s of ["", "null", "[]", "{", "1", '{"m":"__proto__"}', '{"m":"constructor"}', '{"m":"cmd"}', '{"m":"cmd","cmd":{"c":"gone","p":0}}', '{"m":"cmd","cmd":{"c":"here","p":0,"v":false}}', '{"m":"cmd","cmd":{"c":"build","t":"toString","x":3,"y":3}}',
    '{"m":"cmd","cmd":{"c":"build","t":"pfeil","x":3.5,"y":3}}', '{"m":"cmd","cmd":{"c":"build","t":"pfeil","x":-1,"y":3}}', '{"m":"cmd","cmd":{"c":"sell","id":"1"}}', '{"m":"cmd","cmd":{"c":"aim","id":1,"aim":["first"]}}', '{"m":"cmd","cmd":{"c":"send","to":0,"gold":-5,"wood":0}}', '{"m":"cmd","cmd":{"c":"send","to":0,"gold":1.5,"wood":0}}', '{"m":"cmd","cmd":{"c":"build","t":"pfeil","x":60,"y":60}}', '{"m":"cmd","cmd":{"c":"cast","x":1.5,"y":3}}', '{"m":"cmd","cmd":{"c":"cast","x":3}}', '{"m":"cmd","cmd":{"c":"vote","k":3}}', '{"m":"cmd","cmd":{"c":"vote","k":"1"}}', '{"m":"spell","spell":"gold"}', '{"m":"speed","v":1000}', '{"m":"ping","x":null,"y":1}', '{"m":"diff","diff":"schwer"}']) raw(s);
  assert.equal(room.sim.S.towers.length, 0); assert.equal(room.sim.S.players[0].gone, false); assert.equal(room.speed, 1); assert.equal(room.players[0].spell, "frost"); assert.ok(app.rooms.size);
  const open = () => new Promise(r => { const w = new WebSocket(`ws://${base}/ws`); w.on("error", () => {}); w.on("open", () => r(w)); }), closed = w => new Promise(r => w.on("close", r));
  let w = await open(); let c = closed(w); w.send("x".repeat(5000)); await c;                                  // zu groß
  w = await open(); c = closed(w); for (let i = 0; i < 200; i++) w.send("{}"); await c;                      // zu viele
  w = await open(); c = closed(w); for (let i = 0; i < 12; i++) w.send(JSON.stringify({ m: "join", v: SIM_VERSION, code: "AAAAA", name: "x" })); await c;   // Codes raten
  for (const p of ["/server.js", "/package.json", "/../server.js", "/%2e%2e/server.js", "/index.original.html", "/node_modules/ws/index.js"]) assert.equal((await fetch(`http://${base}${p}`)).status, 404, p);
  for (const p of ["/", "/sim.js", "/net.js", "/sound.js", "/fonts/fonts.css", "/health"]) assert.equal((await fetch(`http://${base}${p}`)).status, 200, p);
  await x.end();
});

test("Fehlerhafte Nachricht über dem Verbindungslimit beendet den Server nicht", async () => {
  const x = await setup(1, { maxConns: 1 });
  const ws = new WebSocket(`ws://${x.base}/ws`); ws.on("error", () => {});
  const closed = new Promise(r => ws.on("close", r));
  ws.on("open", () => ws.send("x".repeat(5000)));      // größer als maxPayload
  await closed; await wait(100);
  assert.equal((await fetch(`http://${x.base}/health`)).status, 200);
  assert.ok(x.app.rooms.has(x.code)); await x.end();
});

test("Belegter Port: kurze Meldung statt Fehlerausgabe", async () => {
  const x = await setup(1), port = x.app.server.address().port;
  const { status, stderr } = await new Promise(done => require("node:child_process").execFile(process.execPath, [require.resolve("../server.js")],
    { env: { ...process.env, PORT: port, HOST: "127.0.0.1" }, timeout: 10000 }, (e, _, stderr) => done({ status: e && e.code, stderr })));
  assert.equal(status, 1); assert.equal(stderr.trim(), `Port ${port} ist schon belegt. Anderer Port: PORT=9000 npm start`); await x.end();
});

test("Startmeldung nennt die Adressen im Netz nur, wenn der Server überall lauscht", async () => {
  const nets = { lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }], eth0: [{ family: "IPv4", address: "192.168.1.20", internal: false }, { family: "IPv6", address: "fe80::1", internal: false }], wlan0: [{ family: "IPv4", address: "10.0.0.7", internal: false }] };
  const fake = "data:text/javascript," + encodeURIComponent(`import os from "node:os"; os.networkInterfaces = () => (${JSON.stringify(nets)});`);
  const start = async HOST => {                         // HOST leer: Vorgabe 0.0.0.0
    const probe = require("node:net").createServer().listen(0); await new Promise(r => probe.once("listening", r));
    const { port } = probe.address(); await new Promise(r => probe.close(r));
    const p = require("node:child_process").spawn(process.execPath, ["--import", fake, require.resolve("../server.js")], { env: { ...process.env, PORT: port, HOST }, timeout: 10000 });
    let out = ""; const closed = new Promise(r => p.on("close", r));
    for (const s of [p.stdout, p.stderr]) s.on("data", d => { out += d; p.kill(); });
    await closed; return out.trim().replaceAll(`:${port}`, ":PORT").split("\n");
  };
  const [all, one] = await Promise.all([start(""), start("127.0.0.1")]);
  assert.deepEqual(all, ["Greiffenwald-TD läuft auf http://localhost:PORT", "Im Netzwerk: http://192.168.1.20:PORT", "Im Netzwerk: http://10.0.0.7:PORT"]);
  assert.deepEqual(one, ["Greiffenwald-TD läuft auf http://127.0.0.1:PORT"]);
});

test("Abbruch ohne Sitzungsspeicher beendet die Koop-Partie sauber", async () => {
  const x = await setup(1), c = x.cs[0]; await go(x);
  c.store.getItem = () => { throw new Error("gesperrt"); };
  await x.app.close(); await until(() => c.byes.length, "Abmeldung");
  assert.equal(c.net.room, null); assert.equal(c.net.on, false); assert.equal(c.errs.length, 0); clearInterval(c.run);
});
