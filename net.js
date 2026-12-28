"use strict";
/* Verbindung zum Koop-Server. Rechnet die Simulation im Takt des Servers mit.
   on: { room, snap, err, note, cur, ping, bye, link } */
function createNet(sim, on, url, store) {
  const SEAT = "greiffenwald-td-seat";
  let ws = null, queue = [], to = 0, acc = 0, ready = false, waiting = 0, retry = 0, timer = 0, first = null;
  const net = { on: false, room: null, desyncs: 0, send, cmd, create: name => open({ m: "create", name }), join: (code, name) => open({ m: "join", code, name }), resume, leave, advance,
    get lag() { return ready ? to - sim.S.tick : 0; } };
  // Der Platz gilt je Browserfenster und übersteht ein Neuladen
  const seat = { get() { try { return JSON.parse((store || sessionStorage).getItem(SEAT)); } catch { return null; } }, set(v) { try { v ? (store || sessionStorage).setItem(SEAT, JSON.stringify(v)) : (store || sessionStorage).removeItem(SEAT); } catch { /* geht auch ohne */ } } };

  // Viele Aktionen auf einmal strecken: Der Server trennt bei mehr als 40 Nachrichten je Sekunde (Vorrat 80)
  let outbox = [], credit = 40, creditAt = 0, pump = 0;
  function cmd(c) { outbox.push(c); drain(); }
  function drain() {
    clearTimeout(pump); const now = Date.now(); credit = Math.min(40, credit + (now - creditAt) * 0.025); creditAt = now;
    while (outbox.length && credit >= 1) { credit--; send({ m: "cmd", cmd: outbox.shift() }); }
    if (outbox.length) pump = setTimeout(drain, 50);
  }
  function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
  function open(msg) {
    first = msg; close(); clearTimeout(timer);
    const sock = ws = new WebSocket(url);
    sock.onopen = () => { if (sock !== ws) return; waiting = Date.now(); send({ v: SIM_VERSION, ...first }); };
    sock.onmessage = e => { if (sock === ws) receive(JSON.parse(e.data)); };
    sock.onclose = () => {
      if (sock !== ws) return;
      ws = null; ready = false; queue = []; outbox = [];
      const s = seat.get();
      if (net.on && s) { on.link(false); timer = setTimeout(() => open({ m: "back", ...s }), Math.min(5000, 400 * 2 ** retry++)); }
      else if (net.room) { stop(); on.bye("Die Verbindung zum Server ist abgebrochen."); }   // ohne gemerkten Platz keine Rückkehr
      else { net.on = false; on.err("Der Server ist nicht erreichbar."); }
    };
  }
  function close() { const s = ws; ws = null; if (s) s.close(); }
  function resume() { const s = seat.get(); if (s) { net.on = true; open({ m: "back", ...s }); } return !!s; }
  function stop() { seat.set(null); clearTimeout(timer); net.on = ready = false; net.room = null; queue = []; outbox = []; close(); }
  function leave() { send({ m: "leave" }); stop(); }
  function sync() { ready = false; queue = []; waiting = Date.now(); send({ m: "sync" }); }

  function receive(d) {
    if (d.m === "room") {
      const back = retry > 0; retry = 0; net.on = true; net.room = d; seat.set({ code: d.code, token: d.token });
      if (!d.started) { ready = false; queue = []; }
      else if (!ready) waiting = Date.now();                             // der Server schickt den Stand gleich von selbst
      if (back) on.link(true);
      on.room(d);
    } else if (d.m === "snap") { sim.restore(d.s); queue = []; to = sim.S.tick; acc = 0; ready = true; waiting = 0; on.snap(); }
    else if (d.m === "t") {
      if (!ready) return;
      to = d.to; for (const q of d.q) queue.push(q);
      if (to - sim.S.tick > 1800) { ready = false; queue = []; }        // Fenster war im Hintergrund: später ganzen Stand holen
    } else if (d.m === "bye") { stop(); on.bye(d.text); }
    else if (on[d.m]) on[d.m](d);
  }

  // Aktionen und Prüfsummen, die genau vor dem nächsten Takt an der Reihe sind
  function runQueue() {
    while (queue.length && queue[0][0] <= sim.S.tick) {
      const [at, p, x] = queue.shift();
      const bad = at < sim.S.tick || (p === "h" ? sim.hash() !== x : sim.apply(p, x) !== null);
      if (bad) { net.desyncs++; console.warn("Stand weicht ab, hole ihn neu", at); sync(); return false; }
    }
    return true;
  }
  function advance(dt, speed) {
    if (!net.room || !net.room.started) return;
    if (!ready) { if (Date.now() - waiting > 2000 && ws && ws.readyState === 1) sync(); return; }
    const want = 6 * speed, lag = to - sim.S.tick;                       // etwa 100 ms Puffer gegen Ruckeln
    if (lag > 60 * speed) acc = Math.min(lag, 240);                      // weit zurück: aufholen
    else acc += dt * 60 * speed * Math.max(0.5, Math.min(2, 1 + (lag - want) / (want * 4)));
    if (!runQueue()) return;
    while (acc >= 1 && sim.S.tick < to && !sim.S.over) { acc--; sim.step(); if (!runQueue()) return; }
    if (sim.S.tick >= to) acc = 0;
  }
  return net;
}
if (typeof module !== "undefined") module.exports = { createNet };
