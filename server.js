"use strict";
/* Koop-Server: liefert die Spieldateien aus und führt je Raum die verbindliche Simulation. */
const http = require("node:http"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { WebSocketServer } = require("ws");
const { SIM_VERSION, TOWERS, DIFFS, AIMS, SPELLS, FIRST_SPELL, MAX_PLAYERS, MAX_XY, createSim } = require("./sim.js");

// Nur diese Dateien sind von außen erreichbar
const FILES = { "/": "index.html", "/index.html": "index.html", "/sim.js": "sim.js", "/net.js": "net.js", "/sound.js": "sound.js", "/fonts/fonts.css": "fonts/fonts.css" };
for (const f of fs.readdirSync(path.join(__dirname, "fonts"))) if (f.endsWith(".woff2")) FILES["/fonts/" + f] = "fonts/" + f;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2" };
const HEADERS = {
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
};
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // ohne I, O, 0, 1

function startServer(opts = {}) {
  const { port = 8080, host = "0.0.0.0", graceMs = 120000, maxRooms = 200, maxConns = 800, frameMs = 50 } = opts;
  const cache = new Map(Object.entries(FILES).map(([url, f]) => [url, { body: fs.readFileSync(path.join(__dirname, f)), type: MIME[path.extname(f)] }]));
  const rooms = new Map();

  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    if (url === "/health") { res.writeHead(200, { "content-type": "text/plain" }).end("ok"); return; }
    const f = cache.get(url);
    if (!f) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Nicht gefunden"); return; }
    res.writeHead(200, { ...HEADERS, "content-type": f.type, "content-length": f.body.length, "cache-control": f.type === "font/woff2" ? "public, max-age=604800" : "no-cache" });
    res.end(req.method === "HEAD" ? undefined : f.body);
  });

  /* ---------- Senden ---------- */
  const send = (ws, msg) => {
    if (!ws || ws.readyState !== 1) return;
    if (ws.bufferedAmount > 4e6) { ws.terminate(); return; }   // kommt nicht mehr hinterher
    ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
  };
  const cast = (room, msg, except) => { const s = JSON.stringify(msg); for (const p of room.players) if (p.ws && p.ws !== except) send(p.ws, s); };
  const note = (room, text) => cast(room, { m: "note", text });
  // Gastgeber ist, wer den Raum geöffnet hat; fehlt er, der erste Anwesende. Die Reihenfolge der Spieler sind ihre Positionen
  const hostOf = room => { const k = room.players.indexOf(room.lead), ok = p => p.ws && !p.gone; return k >= 0 && ok(room.lead) ? k : room.players.findIndex(ok); };
  function sendRoom(room) {
    const msg = { m: "room", code: room.code, host: hostOf(room), diff: room.diff, started: room.started, paused: room.paused, speed: room.speed,
      players: room.players.map(p => ({ name: p.name, here: !!p.ws, gone: p.gone, spell: p.spell })) };
    room.players.forEach((p, i) => send(p.ws, { ...msg, you: i, token: p.token }));
  }
  // Aufgelaufene Aktionen verteilen, danach dürfen Clients bis zum aktuellen Takt rechnen
  function flush(room) {
    const S = room.sim.S;
    if (!room.queue.length && room.sent === S.tick) return;
    if (S.tick - room.hashed >= 60 || S.over && room.hashed !== S.tick) { room.queue.push([S.tick, "h", room.sim.hash()]); room.hashed = S.tick; }
    cast(room, { m: "t", to: S.tick, q: room.queue }); room.queue = []; room.sent = S.tick;
  }
  const sendSnap = (room, ws) => { flush(room); send(ws, { m: "snap", s: room.sim.snapshot() }); };
  function apply(room, p, cmd) {
    const at = room.sim.S.tick, err = room.sim.apply(p, cmd);
    if (!err) room.queue.push([at, p, cmd]);
    return err;
  }

  /* ---------- Räume ---------- */
  function newCode() { let c; do c = Array.from({ length: 5 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join(""); while (rooms.has(c)); return c; }
  function seat(room, ws, name) {
    const p = { name, ws, token: crypto.randomBytes(16).toString("hex"), left: 0, gone: false, spell: FIRST_SPELL };
    room.players.push(p); ws.room = room; ws.player = p; sendRoom(room);
  }
  const cleanName = v => typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 16) : "";
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  // Nimmt nur bekannte Felder in erlaubten Grenzen an und baut die Aktion neu auf
  function cleanCmd(c) {
    if (!c || typeof c !== "object") return null;
    if (c.c === "build") return typeof c.t === "string" && Object.hasOwn(TOWERS, c.t) && isInt(c.x, 0, MAX_XY) && isInt(c.y, 0, MAX_XY) ? { c: "build", t: c.t, x: c.x, y: c.y } : null;
    if (c.c === "up" || c.c === "sell") return isInt(c.id, 1, 1e9) ? { c: c.c, id: c.id } : null;
    if (c.c === "spec") return isInt(c.id, 1, 1e9) && isInt(c.k, 0, 1) ? { c: "spec", id: c.id, k: c.k } : null;
    if (c.c === "aim") return isInt(c.id, 1, 1e9) && typeof c.aim === "string" && Object.hasOwn(AIMS, c.aim) ? { c: "aim", id: c.id, aim: c.aim } : null;
    if (c.c === "ready") return typeof c.v === "boolean" ? { c: "ready", v: c.v } : null;
    if (c.c === "send") return isInt(c.to, 0, MAX_PLAYERS - 1) && isInt(c.gold, 0, 1e9) && isInt(c.wood, 0, 1e9) ? { c: "send", to: c.to, gold: c.gold, wood: c.wood } : null;
    if (c.c === "cast") return c.x === undefined && c.y === undefined ? { c: "cast" } : isInt(c.x, 0, MAX_XY) && isInt(c.y, 0, MAX_XY) ? { c: "cast", x: c.x, y: c.y } : null;
    if (c.c === "vote") return isInt(c.k, 0, 2) ? { c: "vote", k: c.k } : null;
    if (c.c === "endless") return { c: "endless" };
    return null;
  }

  // Verbindung weg. forGood: bewusst verlassen, kein Platz wird freigehalten
  function detach(ws, forGood) {
    const { room, player } = ws; if (!room) return;
    ws.room = ws.player = null;
    if (player.ws !== ws) return;               // wurde bereits durch eine neue Verbindung ersetzt
    const i = room.players.indexOf(player), wasHost = room.started && hostOf(room) === i;
    player.ws = null; player.left = Date.now();
    if (!room.started) { if (forGood) room.players.splice(i, 1); }
    else if (forGood) { player.gone = true; apply(room, -1, { c: "gone", p: i }); note(room, `${player.name} hat die Partie verlassen.`); }
    else { apply(room, -1, { c: "here", p: i, v: false }); note(room, `${player.name} ist getrennt und kann ${Math.round(graceMs / 60000) || 1} Minuten lang zurückkehren.`); }
    if (room.players.every(p => p.gone)) { rooms.delete(room.code); return; }
    sendRoom(room); const next = room.players[hostOf(room)];
    if (wasHost && next) note(room, `${next.name} ist jetzt Gastgeber${room.paused ? " und kann das Spiel fortsetzen" : ""}.`);
  }

  const inLobby = {
    create(ws, d) {
      const name = cleanName(d.name); if (!name) return "Bitte gib einen Namen ein.";
      if (rooms.size >= maxRooms) return "Der Server ist gerade voll. Versuche es später noch einmal.";
      const room = { code: newCode(), diff: "normal", players: [], started: false, paused: false, speed: 1, sim: createSim(), queue: [], sent: 0, hashed: 0, acc: 0 };
      rooms.set(room.code, room); seat(room, ws, name); room.lead = room.players[0]; sendRoom(room);
    },
    join(ws, d) {
      const name = cleanName(d.name); if (!name) return "Bitte gib einen Namen ein.";
      const room = typeof d.code === "string" && rooms.get(d.code.trim().toUpperCase());
      if (!room) { if (++ws.misses > 10) ws.close(1008); return "Diesen Raum gibt es nicht. Prüfe den Code."; }
      if (room.started) return "Diese Partie läuft schon.";
      if (room.players.length >= MAX_PLAYERS) { const k = room.players.findIndex(p => !p.ws); if (k < 0) return `Der Raum ist voll: Es passen höchstens ${MAX_PLAYERS} Spieler hinein.`; room.players.splice(k, 1); }
      seat(room, ws, name);
    },
    back(ws, d) {
      const room = typeof d.code === "string" && rooms.get(d.code), p = room && typeof d.token === "string" && room.players.find(q => q.token === d.token && !q.gone);
      if (!p) { if (++ws.misses > 10) ws.close(1008); send(ws, { m: "bye", text: "Die Partie gibt es nicht mehr, oder dein Platz ist verfallen." }); return; }
      const old = p.ws; p.ws = ws; ws.room = room; ws.player = p;
      if (old) { old.room = old.player = null; send(old, { m: "bye", text: "Du spielst in einem anderen Fenster weiter." }); old.close(); }
      sendRoom(room);
      if (room.started) { apply(room, -1, { c: "here", p: room.players.indexOf(p), v: true }); sendSnap(room, ws); if (!old) note(room, `${p.name} ist wieder da.`); }
    },
  };
  const inRoom = {
    diff(room, i, d) { if (i !== hostOf(room) || room.started || typeof d.diff !== "string" || !Object.hasOwn(DIFFS, d.diff)) return; room.diff = d.diff; sendRoom(room); },
    // Der Zauber hängt am Spieler, nicht am Platz: Beim Tauschen der Positionen wandert er mit
    spell(room, i, d) { if (room.started || typeof d.spell !== "string" || !Object.hasOwn(SPELLS, d.spell)) return; room.players[i].spell = d.spell; sendRoom(room); },
    swap(room, i, d) {                         // die Spieler d.p und d.to tauschen ihre Positionen
      if (i !== hostOf(room)) return "Die Positionen verteilt der Gastgeber.";
      const q = room.players, last = q.length - 1;
      if (room.started || !isInt(d.p, 0, last) || !isInt(d.to, 0, last) || d.p === d.to) return;
      [q[d.p], q[d.to]] = [q[d.to], q[d.p]]; sendRoom(room);
    },
    start(room, i) {
      if (i !== hostOf(room)) return "Nur der Gastgeber kann starten.";
      if (room.started) return;
      room.players = room.players.filter(p => p.ws);
      room.sim.reset(room.diff, room.players.length, { spells: room.players.map(p => p.spell), seed: crypto.randomInt(2 ** 32) });
      Object.assign(room, { started: true, paused: false, speed: 1, queue: [], sent: 0, hashed: 0, acc: 0 });
      sendRoom(room); for (const p of room.players) sendSnap(room, p.ws);
    },
    again(room, i) {
      if (i !== hostOf(room) || !room.started || !room.sim.S.over) return;
      room.started = false; room.players = room.players.filter(p => p.ws); sendRoom(room);
    },
    cmd(room, i, d) {
      const cmd = cleanCmd(d.cmd); if (!room.started || !cmd) return;
      if (cmd.c === "endless" && i !== hostOf(room)) return "Das entscheidet der Gastgeber.";
      return apply(room, i, cmd);
    },
    pause(room, i, d) {
      if (i !== hostOf(room)) return "Pausieren und fortsetzen kann nur der Gastgeber.";
      if (!room.started || typeof d.v !== "boolean" || room.paused === d.v) return;
      room.paused = d.v; sendRoom(room); note(room, `${room.players[i].name} ${d.v ? "hat pausiert." : "setzt das Spiel fort."}`);
    },
    speed(room, i, d) {
      if (i !== hostOf(room)) return "Das Tempo bestimmt der Gastgeber.";
      if (!room.started || !isInt(d.v, 1, 3)) return;
      room.speed = d.v; sendRoom(room);
    },
    cur(room, i, d, ws) {
      const ok = typeof d.t === "string" && Object.hasOwn(TOWERS, d.t) && isInt(d.x, 0, MAX_XY) && isInt(d.y, 0, MAX_XY);
      cast(room, ok ? { m: "cur", p: i, t: d.t, x: d.x, y: d.y } : { m: "cur", p: i, t: null }, ws);
    },
    ping(room, i, d) { if (Number.isFinite(d.x) && Number.isFinite(d.y) && Math.abs(d.x) <= MAX_XY && Math.abs(d.y) <= MAX_XY) cast(room, { m: "ping", p: i, x: d.x, y: d.y }); },
    sync(room, i, d, ws) { const now = Date.now(); if (room.started && now - (ws.synced || 0) > 500) { ws.synced = now; sendSnap(room, ws); } },
  };

  /* ---------- Verbindungen ---------- */
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 });
  wss.on("connection", ws => {
    ws.on("error", () => {});                   // vor dem Limit: Ohne Handler beendet ein Fehler den ganzen Server
    if (wss.clients.size > maxConns) { ws.close(1013); return; }
    Object.assign(ws, { room: null, player: null, alive: true, misses: 0, tokens: 80, seen: Date.now(), idle: Date.now() });
    ws.on("pong", () => { ws.alive = true; });
    ws.on("close", () => detach(ws, false));
    ws.on("message", (data, binary) => {
      const now = Date.now(); ws.tokens = Math.min(80, ws.tokens + (now - ws.seen) * 0.04); ws.seen = now;   // 40 Nachrichten je Sekunde
      if (--ws.tokens < 0) { ws.close(1008); return; }
      let d; try { d = binary ? null : JSON.parse(data.toString()); } catch { d = null; }
      if (!d || typeof d !== "object" || typeof d.m !== "string") return;
      let err;
      if (ws.room) {
        if (d.m === "leave") { detach(ws, true); return; }
        if (Object.hasOwn(inRoom, d.m)) err = inRoom[d.m](ws.room, ws.room.players.indexOf(ws.player), d, ws);
      } else if (Object.hasOwn(inLobby, d.m)) {
        if (d.v !== SIM_VERSION) { send(ws, { m: "bye", text: "Es gibt eine neue Version. Lade die Seite neu." }); return; }
        err = inLobby[d.m](ws, d); ws.idle = now;
      }
      if (err) send(ws, { m: "err", text: err });
    });
  });

  /* ---------- Takt ---------- */
  let last = performance.now();
  function tickRoom(room, dt) {
    const now = Date.now(), here = room.players.some(p => p.ws);
    if (!here) { if (room.players.every(p => now - p.left > graceMs)) rooms.delete(room.code); return; }   // ohne Spieler steht das Spiel
    if (!room.started) {
      const n = room.players.length; room.players = room.players.filter(p => p.ws || now - p.left <= graceMs);
      if (room.players.length !== n) sendRoom(room);
      return;
    }
    room.players.forEach((p, i) => {
      if (p.ws || p.gone || now - p.left <= graceMs) return;
      p.gone = true; apply(room, -1, { c: "gone", p: i }); note(room, `${p.name} ist ausgeschieden. Gold und Türme gehen an die anderen.`); sendRoom(room);
    });
    if (!room.paused && !room.sim.S.over) {
      room.acc += dt * 60 * room.speed;
      while (room.acc >= 1) { room.acc--; room.sim.step(); if (room.sim.S.over) { room.acc = 0; break; } }
    }
    flush(room);
  }
  const loop = setInterval(() => {
    const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now;
    for (const room of rooms.values()) {
      try { tickRoom(room, dt); }
      catch (e) { console.error("Raum abgebrochen:", e); cast(room, { m: "bye", text: "Der Server hatte ein Problem mit dieser Partie." }); for (const p of room.players) if (p.ws) p.ws.room = p.ws.player = null; rooms.delete(room.code); }
    }
  }, frameMs);
  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive || !ws.room && Date.now() - ws.idle > 60000) { ws.terminate(); continue; }
      ws.alive = false; ws.ping();
    }
  }, 15000);

  server.listen(port, host);
  const close = () => new Promise(done => { clearInterval(loop); clearInterval(beat); for (const ws of wss.clients) ws.terminate(); wss.close(); server.close(done); });
  return { server, wss, rooms, close };
}

// Adressen dieses Rechners für die Mitspieler. In Docker ist das nur die Adresse des Containers
const lanUrls = port => Object.values(os.networkInterfaces()).flat().filter(a => a.family === "IPv4" && !a.internal).map(a => `http://${a.address}:${port}`);

module.exports = { startServer };
if (require.main === module) {
  const port = Number(process.env.PORT) || 8080, host = process.env.HOST || "0.0.0.0", app = startServer({ port, host });
  const all = host === "0.0.0.0", lines = [`Greiffenwald-TD läuft auf http://${all ? "localhost" : host}:${port}`, ...(all ? lanUrls(port).map(u => `Im Netzwerk: ${u}`) : [])];
  app.server.on("listening", () => console.log(lines.join("\n")));
  // ws reicht Fehler des HTTP-Servers an wss weiter, dort müssen sie abgefangen werden
  app.wss.on("error", e => { console.error(e.code === "EADDRINUSE" ? `Port ${port} ist schon belegt. Anderer Port: PORT=9000 npm start` : e.message); process.exit(1); });
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { app.close().then(() => process.exit(0)); });
}
