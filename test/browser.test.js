"use strict";
/* Spielt die echte Seite in Chromium durch: Menüs, Klicks, Tasten, Speichern, Koop mit zwei Fenstern.
   Anderer Browser: CHROME_PATH=/pfad/zu/chrome npm test. Ohne Browser werden die Tests übersprungen. */
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), { pathToFileURL } = require("node:url");
const { startServer } = require("../server.js");

const exe = process.env.CHROME_PATH || ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find(p => fs.existsSync(p));
let chromium = null;
try { ({ chromium } = require("playwright-core")); } catch { /* ohne Entwicklungspakete installiert */ }
const skip = !chromium ? "playwright-core fehlt (npm ci)" : !exe ? "kein Chromium gefunden (CHROME_PATH setzen)" : false;
if (skip && process.env.CI) throw new Error(`Browser-Tests dürfen in der CI nicht ausfallen: ${skip}`);

let browser, app, base;
test.before(async () => {
  if (skip) return;
  app = startServer({ port: 0, host: "127.0.0.1" }); await new Promise(r => app.server.once("listening", r));
  base = `http://127.0.0.1:${app.server.address().port}/`;
  browser = await chromium.launch({ executablePath: exe });
});
test.after(async () => { if (browser) await browser.close(); if (app) await app.close(); });

// Jedes Fenster hat eigenen Speicher; Fehler der Seite sammelt page.errors
async function open(t, url, hasTouch = false, deviceScaleFactor = 1) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, hasTouch, deviceScaleFactor }); t.after(() => ctx.close());
  const page = await ctx.newPage(); page.setDefaultTimeout(20000); page.errors = [];
  page.on("pageerror", e => page.errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") page.errors.push(m.text()); });
  await page.goto(url);
  return page;
}
// S, sim, net, view, me: Variablen des Spiels, in evaluate() direkt erreichbar
const state = page => page.evaluate(() => ({ wave: S.wave, gold: S.players[me].gold, lives: S.lives, timer: S.timer, towers: S.towers.map(t => [t.type, t.x, t.y, t.lvl, t.owner]) }));

// Erstes erlaubtes Feld, das im Bild liegt und das kein Bedienelement verdeckt. Nicht am Rand, dort schiebt der Zeiger große Karten weiter
async function free(page, type) {
  const spot = await page.evaluate(type => {
    const r = cv.getBoundingClientRect();
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const px = r.left + (x * view.s + view.ox) / view.dpr, py = r.top + (y * view.s + view.oy) / view.dpr;
      if (Math.min(px - r.left, r.right - px, py - r.top, r.bottom - py) > EDGE && document.elementFromPoint(px, py) === cv && !sim.checkBuild(me, type, x, y).err) return { x, y, px, py };
    }
    return null;
  }, type);
  assert.ok(spot, "kein freier Bauplatz gefunden"); return spot;
}
async function build(page, key, type) {
  await page.keyboard.press(key);
  const spot = await free(page, type);
  await page.mouse.click(spot.px, spot.py);
  await page.waitForFunction(({ x, y }) => S.towers.some(t => t.x === x && t.y === y), spot);
  await page.keyboard.press("Escape");
  return spot;
}

// Zwei Tests gleichzeitig: mehr bringt nichts, weil Chromium dann dem Gleichlauf-Test die Rechenzeit nimmt
test.describe("Browser", { concurrency: 2 }, () => {

test("Einzelspiel: bauen, aufwerten, Welle, speichern, fortsetzen", { skip }, async t => {
  const page = await open(t, base);
  await page.click('[data-diff="normal"]');
  assert.ok(await page.isHidden("#menu"));
  const fresh = await state(page);
  assert.deepEqual([fresh.wave, fresh.gold, fresh.lives, fresh.towers], [0, 130, 20, []]); assert.ok(await page.isHidden("#dock"));

  const spot = await build(page, "Q", "pfeil");
  assert.equal((await state(page)).gold, 115);
  await page.mouse.click(spot.px, spot.py);                       // Turm auswählen
  await page.click('#card button[aria-label="Aufwerten (U)"]');
  await page.waitForFunction(() => S.towers[0].lvl === 1);

  await page.keyboard.press("n");
  await page.waitForFunction(() => S.wave === 1 && S.creeps.length > 0);
  const tick = await page.evaluate(() => S.tick);
  await page.waitForFunction(n => S.tick > n + 30, tick);          // die Schleife der Seite läuft von selbst
  await page.keyboard.press("p");
  assert.match(await page.textContent("#bPause"), /Weiter/);
  const done = await page.evaluate(() => { for (let i = 0; i < 60 * 300 && S.timer === null; i++) sim.step(); return S.timer !== null; });   // Rest der Welle vorspulen
  assert.ok(done, "Welle 1 endet nicht");

  const before = await state(page);
  await page.reload();
  await page.click('[data-act="load"]');
  const after = await state(page);
  assert.equal(after.towers.length, 1);
  assert.deepEqual([after.wave, after.gold, after.lives, after.towers], [before.wave, before.gold, before.lives, before.towers]);
  assert.deepEqual(page.errors, []);
});

// Spult die laufende Welle vor, alle Gegner fallen sofort. true: Es ist wieder Bauzeit
const clearWave = page => page.evaluate(() => { for (let i = 0; i < 60 * 300 && (S.spawn || S.creeps.length) && !S.over; i++) { for (const c of S.creeps) { c.hp = 0; c.dotT = c.dots = 1; } sim.step(); } for (let i = 0; i < 2 && !S.over; i++) sim.step(); return S.timer !== null; });
// Ruft und räumt alle Wellen, bis das Level gewonnen ist
async function winLevel(page) {
  while (!await page.evaluate(() => { if (!S.over) { paused = true; act({ c: "ready", v: true }); } return S.over; })) await clearWave(page);
  assert.match(await page.textContent("#sheet"), /Sieg!/);
}

// Das Testlevel gibt es im Spiel nicht: Es wird beim Ausliefern an sim.js angehängt
test("Level: eigene Karte, Wellenzahl, Vorschau und Gelände, Speichern, Sieg ohne Endlosmodus", { skip }, async t => {
  const page = await open(t, base), read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
  await page.route("**/sim.js", r => r.fulfill({ contentType: "text/javascript", body: `${read("../sim.js")}\nLEVELS.probe = ${read("level.json")};` })); await page.reload();
  await page.evaluate(() => { store.set("-bests", { normal: 2 }); start("normal", "probe"); });
  const shown = () => page.evaluate(() => { ui(true); return { wave: $("rWave").textContent, list: [...$("waveList").children].map(l => l.firstChild.textContent), size: [W, H], info: $("stats").textContent, gate: String(GATE) }; });
  let now = await shown(); assert.equal(now.wave, "0 / 4"); assert.deepEqual(now.list, ["1. Waldwichte", "2. Graupelzwölfe", "3. Flederratten", "4. Ogerhäuptling"]); assert.deepEqual([now.size, now.gate], [[16, 10], "15,7"]); assert.match(now.info, /Als Nächstes: Waldwichte/);
  assert.ok(await page.isHidden("#dock"));

  // Nach einer Größenänderung malt der Hintergrund-Thread das Gelände: dieselbe Karte wie auf der Seite selbst
  assert.ok(await page.evaluate(() => painters.length > 0)); await page.setViewportSize({ width: 1100, height: 800 }); await page.waitForFunction(() => ground0.w === cv.width && ground0.h === cv.height && ground0.map === "probe" && terrain instanceof ImageBitmap);
  assert.equal(await page.evaluate(() => {
    const pixels = c => { const o = document.createElement("canvas"); o.width = ground0.w; o.height = ground0.h; const g = o.getContext("2d"); g.drawImage(c, 0, 0); return g.getImageData(0, 0, o.width, o.height).data; };
    const a = pixels(terrain), b = pixels(paintTerrain(ground0)); let far = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 8) far++; return far / a.length < 0.01;      // Threads und Seite glätten Kanten etwas verschieden, bei einer falschen Karte wären es viel mehr
  }), true, "Gelände aus dem Hintergrund-Thread weicht ab");

  await build(page, "Q", "pfeil"); assert.match(await page.evaluate(() => act({ c: "build", t: "klinge", x: 7, y: 5 })), /nicht verfügbar/);
  const clear = () => clearWave(page);
  await page.evaluate(() => { paused = true; act({ c: "ready", v: true }); }); assert.ok(await clear());
  await page.reload(); await page.click('[data-act="campaign"]'); await page.click('[data-act="loadlevel"]'); now = await shown(); assert.equal(now.wave, "1 / 4"); assert.deepEqual(now.size, [16, 10]); assert.equal((await state(page)).towers.length, 1);

  for (let n = 2; n <= 4; n++) { await page.evaluate(() => { paused = true; act({ c: "ready", v: true }); }); await clear(); }
  assert.match(await page.textContent("#sheet"), /Sieg!.*Alle Wellen sind überstanden/s); assert.equal(await page.locator('[data-act="endless"]').count(), 0); assert.deepEqual(await page.evaluate(() => bests()), { normal: 2 });
  await page.click('[data-act="campaign"]'); await page.click('[data-act="main"]'); await page.click('[data-diff="normal"]'); now = await shown(); assert.equal(now.wave, "0 / 30"); assert.deepEqual(now.size, [26, 14]);
  assert.ok(await page.evaluate(() => painters.length > 0)); assert.deepEqual(page.errors, []);
});

test("Kampagne: Level gewinnen, nächstes Level und Turm frei, Fortschritt übersteht Neuladen", { skip }, async t => {
  const page = await open(t, base), node = k => page.locator(`[data-node="${k}"]`), towers = () => page.evaluate(() => { ui(true); return [...document.querySelectorAll("#card button:not(.locked)")].map(b => b.getAttribute("aria-label")); });
  await page.click('[data-act="campaign"]');
  assert.match(await node("waldrand").getAttribute("aria-label"), /offen/); assert.match(await node("raeuberfurt").getAttribute("aria-label"), /gesperrt/); assert.ok(await node("raeuberfurt").isDisabled());
  assert.match(await page.textContent("#brief"), /Am Waldrand.*Greiffenwalds.*8 Wellen:.*Waldwichte \(Leichte Rüstung\).*Neue Türme:.*Pfeilturm, Palisade/s);
  await page.evaluate(() => chooseLevel({ dataset: { level: "raeuberfurt" } })); assert.ok(await page.isVisible("#menu"), "gesperrtes Level startet nicht");

  await page.click('[data-level="waldrand"]'); assert.deepEqual(await towers(), ["Pfeilturm (Q)", "Palisade (Y)"]); assert.equal(await page.locator("#card button.locked").count(), 7);
  await page.keyboard.press("w"); assert.equal(await page.evaluate(() => mode), null); assert.match(await page.textContent("#log"), /Klingenturm: Gibt es ab Level 2, Räuberfurt/);
  await page.click('#card button[aria-label="Klingenturm, gesperrt (W)"]', { force: true }); assert.equal(await page.evaluate(() => mode), null);
  await build(page, "Q", "pfeil"); await page.keyboard.press("Escape"); assert.match(await page.textContent("#brief"), /Weiterspielen/); await page.keyboard.press("Escape"); assert.ok(await page.isHidden("#menu"));

  // Verloren: noch einmal oder zurück zur Karte, freigeschaltet ist nichts
  await page.evaluate(() => { S.wave = 3; S.lives = 0; S.over = true; finish(false); }); assert.match(await page.textContent("#sheet"), /Das Tor ist gefallen.*2 von 8 Wellen/s); assert.equal(await page.locator('[data-level="raeuberfurt"]').count(), 0);
  await page.click('[data-act="campaign"]'); assert.ok(await node("raeuberfurt").isDisabled()); await page.click('[data-level="waldrand"]'); assert.deepEqual(await page.evaluate(() => [S.map, S.wave, S.towers.length]), ["waldrand", 0, 0]);

  await winLevel(page); assert.match(await page.textContent("#sheet"), /Freigeschaltet: Klingenturm/); assert.deepEqual(await page.evaluate(() => store.get("-kampagne").won), ["waldrand"]);
  await page.reload(); await page.click('[data-act="campaign"]'); assert.match(await node("waldrand").getAttribute("aria-label"), /gewonnen/); assert.match(await page.textContent("#brief"), /Räuberfurt.*Neuer Turm:.*Klingenturm/s);
  await node("waldrand").click(); await page.click('[data-level="waldrand"]'); await winLevel(page); assert.doesNotMatch(await page.textContent("#sheet"), /Freigeschaltet/, "nur beim ersten Mal");
  await page.click('[data-level="raeuberfurt"]'); assert.deepEqual(await towers(), ["Pfeilturm (Q)", "Klingenturm (W)", "Palisade (Y)"]); await build(page, "W", "klinge");
  await winLevel(page); assert.equal(await page.locator('[data-level="fledermoor"]').count(), 1); assert.doesNotMatch(await page.textContent("#sheet"), /Freigeschaltet/, "Level 3 bringt keinen Turm"); assert.deepEqual(await page.evaluate(() => [store.get("-kampagne").won, store.get("-level"), bests()]), [["waldrand", "raeuberfurt"], null, {}]);
  await page.evaluate(() => { start("normal", levelKeys.at(-1)); S.wave = 12; S.over = S.won = true; finish(true); }); assert.match(await page.textContent("#sheet"), /letzte Level/); assert.equal(await page.locator("#sheet [data-level]").count(), 1);
  assert.deepEqual(page.errors, []);
});

test("Kampagne: Hinweise in Level 1 folgen den Schritten, nur bis zum ersten Sieg; zwei Portale", { skip }, async t => {
  const page = await open(t, base), hint = () => page.evaluate(() => { ui(true); return $("hint").hidden ? "" : $("hint").textContent; }), go = (level, won = []) => page.evaluate(([level, won]) => { wonSet.clear(); store.set("-kampagne", { won }); start("normal", level); paused = true; }, [level, won]);
  assert.equal(await hint(), ""); await go("waldrand"); assert.match(await hint(), /Pfeilturm.*Q/);
  assert.equal(await page.evaluate(() => act({ c: "build", t: "pfeil", x: 6, y: 1 })), null); assert.match(await hint(), /Palisaden.*Y/, "der Turm neben dem Weg ist noch kein Umweg"); assert.equal(await page.evaluate(() => act({ c: "build", t: "wall", x: 8, y: 3 })), null); assert.match(await hint(), /Welle.*N/);
  await page.evaluate(() => act({ c: "ready", v: true })); assert.match(await hint(), /werte ihn auf/); await page.evaluate(() => { S.players[0].gold = 99; act({ c: "up", id: S.towers[0].id }); }); assert.match(await hint(), /Zinsen/);
  await page.evaluate(() => { act({ c: "sell", id: S.towers[0].id }); }); assert.match(await hint(), /Zinsen/, "geht nicht zurück"); await page.keyboard.press("Escape"); assert.equal(await hint(), "");
  await go("waldrand", ["waldrand"]); assert.equal(await hint(), ""); await go("raeuberfurt"); assert.equal(await hint(), "");
  await go("zwillingspfad"); assert.deepEqual(await page.evaluate(() => [PORTALS.length, RUNES.length, curPaths().length]), [2, 2, 2]); await page.evaluate(() => act({ c: "ready", v: true })); await page.evaluate(() => { for (let i = 0; i < 300; i++) sim.step(); }); assert.deepEqual(await page.evaluate(() => [...new Set(S.creeps.map(c => c.lane))].sort()), [0, 1]);
  assert.deepEqual(page.errors, []);
});

test("Kampagne: Sterne im Spiel, im Ergebnis und auf der Karte, über mehrere Versuche gesammelt", { skip }, async t => {
  const page = await open(t, base), goals = () => page.evaluate(() => { ui(true); return $("goals").innerText.split("\n").map(l => l.trim()); }), list = () => page.evaluate(() => [...document.querySelectorAll(".stars li")].map(l => l.textContent.trim())), saved = () => page.evaluate(() => store.get("-kampagne").stars);
  await page.evaluate(() => store.set("-kampagne", { won: ["waldrand"] })); await page.click('[data-act="campaign"]');                          // Fortschritt von vor den Sternen
  assert.deepEqual(await list(), ["☆ Level gewinnen", "☆ kein Leben verlieren", "☆ ohne Klingenturm"]); assert.match(await page.getAttribute('[data-node="waldrand"]', "aria-label"), /1 von 3 Sternen/);
  await page.click('[data-level="raeuberfurt"]'); assert.deepEqual(await goals(), ["★ kein Leben verlieren", "★ ohne Klingenturm"]); assert.match(await page.evaluate(() => towerTip("klinge")), /Kostet dich den Stern/);
  await build(page, "W", "klinge"); await page.evaluate(() => { act({ c: "sell", id: S.towers[0].id }); ui(true); }); assert.deepEqual(await goals(), ["★ kein Leben verlieren", "☆ ohne Klingenturm verfehlt"]); assert.match(await page.textContent("#log"), /Stern verpasst: ohne Klingenturm/);
  await winLevel(page); assert.deepEqual(await list(), ["★ Level gewinnen", "★ kein Leben verlieren", "☆ ohne Klingenturm (fehlt noch)"]); assert.deepEqual(await saved(), { waldrand: [], raeuberfurt: [2] });
  // Zweiter Versuch: Stern 3, dafür zu viele Leben verloren. Stern 2 bleibt
  await page.click('[data-level="raeuberfurt"]'); await page.evaluate(() => { S.lives -= 3; }); assert.deepEqual(await goals(), ["☆ kein Leben verlieren verfehlt", "★ ohne Klingenturm"]);
  await winLevel(page); assert.deepEqual(await list(), ["★ Level gewinnen", "★ kein Leben verlieren (schon geholt)", "★ ohne Klingenturm"]); assert.deepEqual(await saved(), { waldrand: [], raeuberfurt: [2, 3] });
  await page.reload(); assert.match(await page.textContent('[data-act="campaign"]'), /2 von 6 Leveln, 4 von 18 Sternen/); await page.click('[data-diff="normal"]'); await page.evaluate(() => ui(true)); assert.ok(await page.isHidden("#goals"));
  // Unsinn im Speicher zählt nicht
  assert.deepEqual(await page.evaluate(() => [5, null, [], { waldrand: 2 }, { waldrand: ["2", 1, 9, null] }, { fehlt: [2, 3] }].map(stars => { starSet.clear(); wonSet.clear(); store.set("-kampagne", { won: ["waldrand"], stars }); return countStars(); })), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(page.errors, []);
});

test("Kampagne und Schnelles Spiel haben getrennte Spielstände", { skip }, async t => {
  const page = await open(t, base), saves = () => page.evaluate(() => [store.get("-save"), store.get("-level")].map(d => d && [d.level ?? null, d.towers.length]));
  await page.evaluate(() => store.set("-kampagne", { won: ["waldrand"] }));
  await page.click('[data-diff="schwer"]'); await build(page, "E", "kanone"); await page.click("#bMenu"); await page.click('[data-act="campaign"]');
  await page.click('[data-level="raeuberfurt"]'); assert.ok(await page.isHidden("#menu"), "keine Rückfrage, es geht nichts verloren"); await build(page, "Q", "pfeil"); await build(page, "Q", "pfeil"); assert.deepEqual(await saves(), [[null, 1], ["raeuberfurt", 2]]);
  // Ein anderes Level verwirft den Stand der Kampagne, aber erst nach Rückfrage
  await page.click("#bMenu"); await page.click('[data-node="waldrand"]'); await page.click('[data-level="waldrand"]'); assert.match(await page.textContent('[data-level="waldrand"]'), /Noch einmal klicken: Dein Stand in „Räuberfurt“/); assert.equal(await page.evaluate(() => S.map), "raeuberfurt");
  await page.click('[data-act="main"]'); assert.match(await page.textContent("#sheet"), /Weiterspielen.*Räuberfurt.*Schnelles Spiel fortsetzen.*Schwer/s);
  await page.click('[data-act="load"]'); assert.deepEqual(await page.evaluate(() => [S.map, S.diff, S.towers[0].type]), [1, "schwer", "kanone"]); assert.equal(await page.locator("#card button.locked").count(), 0);
  await page.evaluate(() => { S.lives = 0; S.over = true; finish(false); }); assert.deepEqual(await saves(), [null, ["raeuberfurt", 2]]);
  await page.reload(); assert.match(await page.textContent('[data-act="campaign"]'), /Angefangen: Level 2, Räuberfurt/); await page.click('[data-diff="normal"]'); assert.ok(await page.isHidden("#menu"), "keine Rückfrage"); await build(page, "Q", "pfeil");
  await page.reload(); await page.click('[data-act="campaign"]'); await page.click('[data-act="loadlevel"]'); assert.deepEqual(await page.evaluate(() => [S.map, S.towers.length]), ["raeuberfurt", 2]);
  await winLevel(page); assert.deepEqual(await saves(), [[null, 1], null]); assert.deepEqual(page.errors, []);
});

test("Kampagne: Beschädigter Fortschritt und vertauschte Spielstände stören nicht", { skip }, async t => {
  const page = await open(t, base), key = "greiffenwald-td-v1";
  for (const raw of ["{kaputt", "5", "null", "[]", "{}", '{"won":5}', '{"won":"waldrand"}', '{"won":["fehlt","constructor","__proto__",null,7,{}]}']) {
    await page.evaluate(([k, raw]) => localStorage.setItem(k, raw), [key + "-kampagne", raw]); await page.reload(); await page.click('[data-act="campaign"]');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("[data-node]")].map(b => b.disabled)), [false, true, true, true, true, true], raw);
  }
  await page.click('[data-level="waldrand"]'); await winLevel(page); assert.deepEqual(await page.evaluate(() => store.get("-kampagne").won), ["waldrand"]);
  await page.click('[data-level="raeuberfurt"]'); await build(page, "Q", "pfeil");
  await page.evaluate(() => { const l = store.get("-level"), q = createSim(); q.reset("leicht"); store.set("-save", l); store.set("-level", q.saveData()); });       // jeder Stand am falschen Platz
  await page.reload(); assert.equal(await page.locator('[data-act="load"]').count(), 0); await page.click('[data-act="campaign"]'); assert.equal(await page.locator('[data-act="loadlevel"]').count(), 0);
  assert.deepEqual(page.errors, []);
});

test("Kampagne: Levelkarte mit der Tastatur, ohne Server bleibt der Fortschritt erhalten", { skip }, async t => {
  const page = await open(t, pathToFileURL(path.join(__dirname, "../index.html")).href), focused = () => page.evaluate(() => document.activeElement.dataset.node || document.activeElement.dataset.level);
  await page.focus('[data-act="campaign"]'); await page.keyboard.press("Enter"); assert.equal(await focused(), "waldrand");
  await page.keyboard.press("ArrowRight"); assert.equal(await focused(), "waldrand", "gesperrte Level werden übersprungen");
  await page.keyboard.press("Tab"); assert.equal(await focused(), "waldrand"); await page.keyboard.press("Enter"); assert.ok(await page.isHidden("#menu")); await winLevel(page);
  await page.reload(); await page.focus('[data-act="campaign"]'); await page.keyboard.press("Enter"); assert.equal(await focused(), "raeuberfurt");
  await page.keyboard.press("ArrowLeft"); assert.equal(await focused(), "waldrand"); assert.match(await page.textContent("#brief"), /Level 1: Am Waldrand/);
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); assert.equal(await page.evaluate(() => S.map), "raeuberfurt");
  assert.deepEqual(page.errors, []);
});

// Bildschirmpunkt zu Kartenkoordinaten; Klicks genau dorthin
const clickAt = async (page, x, y) => { const p = await page.evaluate(([x, y]) => { const r = cv.getBoundingClientRect(); return [r.left + (x * view.s + view.ox) / view.dpr, r.top + (y * view.s + view.oy) / view.dpr]; }, [x, y]); await page.mouse.click(...p); };
const selected = page => page.evaluate(() => !sel ? null : isTower(sel) ? sel.type : "gegner");

test("Klick auf einen Turm wählt ihn auch neben einem Gegner", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); const { x, y } = await build(page, "Q", "pfeil");
  await page.keyboard.press("n"); await page.waitForFunction(() => S.creeps.length > 0); await page.keyboard.press("p"); assert.equal(await page.evaluate(() => paused), true);
  // Ein einzelner Gegner, dessen Körper um dx, dy neben der Turmmitte liegt
  const enemy = (dx, dy, o = {}) => page.evaluate(([x, y, o]) => { const c = Object.assign(S.creeps[0], { fly: false, boss: false }, o); c.x = x; c.y = y + (c.fly ? 0.5 : 0.1); S.creeps = [c]; sel = null; }, [x + dx, y + dy, o]);
  await enemy(0.9, 0); await clickAt(page, x + 0.4, y); assert.equal(await selected(page), "pfeil", "Gegner nur in der Nähe");
  await enemy(0.9, 0, { boss: true }); await clickAt(page, x + 0.4, y); assert.equal(await selected(page), "pfeil", "Boss nur in der Nähe");
  await enemy(0.1, 0, { fly: true }); await clickAt(page, x + 0.1, y); assert.equal(await selected(page), "gegner", "Flieger direkt getroffen");
  await clickAt(page, x - 0.4, y); assert.equal(await selected(page), "pfeil", "Flieger über dem Turm verfehlt");
  // Ohne Turm im Feld bleibt der große Umkreis
  await page.evaluate(() => { for (const o of S.towers) S.grid[o.y * W + o.x] = null; });
  await enemy(0.9, 0); await clickAt(page, x + 0.4, y); assert.equal(await selected(page), "gegner", "freies Feld, 0,5 entfernt");
  await enemy(1.4, 0, { boss: true }); await clickAt(page, x + 0.4, y); assert.equal(await selected(page), "gegner", "freies Feld, Boss 1,0 entfernt");
  assert.deepEqual(page.errors, []);
});

test("Baumodus: Klick auf den eigenen Turm wählt ihn, Palisaden lassen sich überbauen", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await page.evaluate(() => { S.players[me].gold = 9999; });
  const settle = () => page.waitForTimeout(500), modeOf = () => page.evaluate(() => mode), wallKey = await page.evaluate(() => TOWERS.wall.key);
  const tower = await build(page, "Q", "pfeil"), wall = await build(page, wallKey, "wall"); await settle();
  await page.keyboard.press("q"); await clickAt(page, tower.x, tower.y); assert.deepEqual([await modeOf(), await selected(page)], [null, "pfeil"]);
  await page.keyboard.press(wallKey); await clickAt(page, tower.x, tower.y); assert.deepEqual([await modeOf(), await selected(page)], [null, "pfeil"]);
  await page.keyboard.press(wallKey); await clickAt(page, wall.x, wall.y); assert.deepEqual([await modeOf(), await selected(page)], [null, "wall"]);
  // Turm auf die Palisade: Es wird gebaut, der Baumodus bleibt, auch bei einem versehentlichen Doppelklick
  await page.keyboard.press("q"); await page.mouse.dblclick(wall.px, wall.py);
  assert.deepEqual(await page.evaluate(({ x, y }) => S.towers.filter(o => o.x === x && o.y === y).map(o => o.type), wall), ["pfeil"]); assert.equal(await modeOf(), "pfeil");
  // Ungültiges Feld ohne eigenen Turm: Grund anzeigen, weiterbauen
  await page.evaluate(() => { $("log").textContent = ""; }); const [px, py] = await page.evaluate(() => LANES[0].points[0]); await clickAt(page, px, py);
  assert.match(await page.textContent("#log"), /müssen frei bleiben/); assert.equal(await modeOf(), "pfeil");
  assert.deepEqual(page.errors, []);
});

// Setzt Palisaden (oder andere Türme, auch mit Stufe und Spezialisierung) direkt ins Raster und wartet, bis die Seite sie in der passenden Form zeigt
const setWalls = (page, cells) => page.evaluate(cells => { S.towers = []; S.grid.fill(null); for (const [x, y, type = "wall", lvl = 0, spec] of cells) { const o = { id: S.nextId++, owner: 0, type, x, y, lvl, spec, cd: 0, ang: -1.57, kills: 0, spent: 5, aim: "first", kick: 0 }; S.towers.push(o); S.grid[id(x, y)] = o; } }, cells);
const shows = (page, x, y, links) => page.waitForFunction(([x, y, k]) => { const o = S.grid[id(x, y)]; return o && wallShown.get(o) === k && sprites.get(`turmwall${k}|${Math.round(view.s)}`)?.[0]; }, [x, y, links]);

test("Palisaden: Form passt zu jeder Kombination von Nachbarn", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await page.keyboard.press("p");
  const X = 8, Y = 6, sides = [[0, -1], [1, 0], [0, 1], [-1, 0]], corners = [[1, -1], [1, 1], [-1, 1], [-1, -1]], near = ([dx, dy], type) => [X + dx, Y + dy, type];      // Bits: oben 1, rechts 2, unten 4, links 8
  for (let k = 0; k < 16; k++) { await setWalls(page, [[X, Y], ...sides.filter((_, i) => k >> i & 1).map(d => near(d))]); await shows(page, X, Y, k); }
  // Andere Türme zählen nicht
  await setWalls(page, [[X, Y], ...sides.map(d => near(d, "pfeil"))]); await shows(page, X, Y, 0);
  // Schräg nur, wenn beide Felder dazwischen frei sind
  for (let i = 0; i < 4; i++) {
    const [dx, dy] = corners[i]; await setWalls(page, [[X, Y], near([dx, dy])]); await shows(page, X, Y, 16 << i); await shows(page, X + dx, Y + dy, 16 << (i + 2) % 4);
    await setWalls(page, [[X, Y], near([dx, dy]), near([dx, 0])]); await shows(page, X, Y, dx > 0 ? 2 : 8);
    await setWalls(page, [[X, Y], near([dx, dy]), near([0, dy], "pfeil")]); await shows(page, X, Y, 0);
  }
  // Am Kartenrand geht es nicht auf der anderen Seite weiter
  assert.deepEqual(await page.evaluate(() => { S.grid.fill(null); S.grid[id(W - 1, 4)] = S.grid[id(0, 6)] = { type: "wall" }; const r = [wallLinks(0, 5), wallLinks(W - 1, 5)]; S.grid.fill(null); return r; }), [4, 1]);
  // Die Bilder reichen genau dort bis an die Feldgrenze, wo es weitergeht; oben an der Spitze des hintersten Pfahls, die es nur dort gibt
  const reach = await page.evaluate(() => Array.from({ length: 16 }, (_, k) => {
    const px = 60, b = bakeJob({ name: "turm", args: ["wall", k, 0, 1], px, box: WALL_BOX }), g = b.c.getContext("2d"), solid = (x, y) => g.getImageData(Math.round((x - WALL_BOX[0]) * px), Math.round((y - WALL_BOX[1]) * px), 1, 1).data[3] > 200;
    return [solid(0, -0.85), solid(0.485, 0.1), solid(0, 0.62), solid(-0.485, 0.1)].reduce((n, v, i) => v ? n | 1 << i : n, 0);
  }));
  for (let k = 0; k < 16; k++) { const ends = k === 0 ? 10 : k === 2 || k === 8 ? 10 : k; assert.equal(reach[k], ends, `Form ${k}`); }      // waagrechte Endstücke füllen das Feld
  assert.deepEqual(page.errors, []);
});

test("Palisaden: Bauen, Überbauen und Verkaufen ändert die Nachbarn sofort, Vorschau zeigt die Verbindung", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await page.evaluate(() => { S.players[me].gold = 9999; }); const wallKey = await page.evaluate(() => TOWERS.wall.key);
  const [x, y] = await page.evaluate(() => { for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 3; x++) if ([[0, 0], [1, 0], [0, 1], [1, 1], [2, 0]].every(([a, b]) => !sim.checkBuild(me, "wall", x + a, y + b).err)) return [x, y]; });
  // Bilder der Vorschau mitschreiben
  await page.evaluate(() => { const real = drawTower; window.drawn = []; drawTower = (g, type, look, ...r) => { if (g === ctx && type === "wall") drawn.push(look); return real(g, type, look, ...r); }; });
  const at = async (x, y) => { const p = await page.evaluate(([x, y]) => { const r = cv.getBoundingClientRect(); return [r.left + (x * view.s + view.ox) / view.dpr, r.top + (y * view.s + view.oy) / view.dpr]; }, [x, y]); await page.mouse.move(...p); };
  await page.keyboard.press(wallKey); await clickAt(page, x, y); await shows(page, x, y, 0);
  await at(x + 1, y); await page.waitForFunction(() => { const ok = drawn.includes(8); drawn.length = 0; return ok; }); await shows(page, x, y, 0);      // Vorschau rechts daneben: Verbindung nach links
  await clickAt(page, x + 1, y); await shows(page, x, y, 2); await shows(page, x + 1, y, 8);
  await clickAt(page, x, y + 1); await shows(page, x, y, 6); await shows(page, x, y + 1, 1); await shows(page, x + 1, y, 8);
  await page.keyboard.press("q"); await clickAt(page, x + 1, y); await page.waitForFunction(([x, y]) => S.grid[id(x, y)].type === "pfeil", [x + 1, y]); await shows(page, x, y, 4);
  await page.keyboard.press("Escape"); await page.waitForTimeout(450); await clickAt(page, x, y + 1); assert.equal(await selected(page), "wall"); await page.keyboard.press("v"); await shows(page, x, y, 0);
  // Einfache Grafik nimmt dieselben Formen
  await page.evaluate(() => { gfx = "einfach"; simple = true; }); await page.keyboard.press(wallKey); await clickAt(page, x, y + 1); await shows(page, x, y, 4); await page.waitForFunction(() => arts.has("turmwall4|0|") && arts.has("turmwall1|0|"));
  assert.deepEqual(page.errors, []);
});

test("Ungültiger Spielstand: Menü erscheint, neues Spiel startet", { skip }, async t => {
  const page = await open(t, base), key = "greiffenwald-td-v1-save";
  for (const raw of ["{}", '{"diff":"alt"}', "[]", "5", "{kaputt"]) {
    await page.evaluate(([k, raw]) => localStorage.setItem(k, raw), [key, raw]); await page.reload();
    assert.equal(await page.locator('[data-diff="normal"]').count(), 1, `kein Menü bei ${raw}`);
    assert.equal(await page.locator('[data-act="load"]').count(), 0);
    await page.click('[data-diff="normal"]');                      // ohne Rückfrage, es geht nichts verloren
    assert.ok(await page.isHidden("#menu")); const time = await page.evaluate(() => S.timer);
    await page.waitForFunction(v => S.timer < v, time);
  }
  assert.deepEqual(page.errors, []);
});

test("Spielstand von der alten Karte lässt sich im Menü fortsetzen", { skip }, async t => {
  const page = await open(t, base);
  await page.evaluate(() => store.set("-save", { diff: "normal", gold: 50, wood: 1, lives: 9, wave: 12, endless: false, kills: 99, towers: [["pfeil", 12, 5, 3, 4, 170, "first"], ["wall", 5, 5, 0, 0, 5, "first"]] }));
  await page.reload(); await page.click('[data-act="load"]');
  const s = await state(page); assert.deepEqual([s.wave, s.gold, s.lives, s.towers], [12, 225, 9, []]);
  assert.deepEqual(page.errors, []);
});

test("Menü: „Neues Schnelles Spiel:“ steht über den Schwierigkeiten, sobald es ein Spiel gibt", { skip }, async t => {
  const page = await open(t, base), hard = page.locator('[data-diff="schwer"]');
  const above = () => page.evaluate(() => document.querySelector("[data-diff]").closest(".row").previousElementSibling.textContent.trim());
  const asks = async () => {               // der erste Klick fragt nur nach, das Spiel bleibt
    await hard.click(); assert.match(await hard.textContent(), /Noch einmal klicken/); assert.ok(await page.isVisible("#menu"));
  };
  assert.equal(await above(), "Schnelles Spiel:", "ohne Spiel");
  await page.click('[data-diff="normal"]'); await build(page, "Q", "pfeil");
  await page.click("#bMenu"); assert.equal(await above(), "Neues Schnelles Spiel:", "laufendes Spiel"); await asks();
  assert.deepEqual(await page.evaluate(() => [S.diff, S.towers.length]), ["normal", 1]);
  await page.reload(); await page.waitForSelector('[data-act="load"]'); assert.equal(await above(), "Neues Schnelles Spiel:", "gespeichertes Spiel"); await asks();
  await hard.click(); assert.ok(await page.isHidden("#menu")); assert.equal(await page.evaluate(() => S.diff), "schwer");
  assert.deepEqual(page.errors, []);
});

test("Ohne Server: index.html direkt geöffnet", { skip }, async t => {
  const page = await open(t, pathToFileURL(path.join(__dirname, "../index.html")).href);
  await page.click('[data-act="coop"]');
  assert.match(await page.textContent("#sheet"), /Koop-Server/);
  await page.click('[data-act="main"]'); await page.click('[data-diff="leicht"]');
  await build(page, "Q", "pfeil");
  assert.deepEqual(page.errors, []);
});

test("Koop: Einladungslink, bauen, Welle, neu laden", { skip }, async t => {
  const a = await open(t, base);
  await a.click('[data-act="coop"]'); await a.fill("#iName", "Anna"); await a.click('[data-act="create"]');
  const link = await a.inputValue("#iLink");
  const b = await open(t, link);
  await b.fill("#iName", "Ben"); await b.click('[data-act="join"]');
  await a.waitForFunction(() => document.querySelectorAll("#crew li").length === 2);
  await a.click('[data-act="go"]');
  for (const p of [a, b]) await p.waitForFunction(() => joined && S.players.length === 2 && document.getElementById("menu").hidden);

  await build(a, "Q", "pfeil"); await build(b, "Q", "pfeil");
  for (const p of [a, b]) {                                         // beide sehen beide Türme
    await p.waitForFunction(() => S.towers.length === 2);
    assert.deepEqual((await state(p)).towers.map(x => x[4]).sort(), [0, 1]);
  }
  await a.keyboard.press("n"); await b.keyboard.press("n");
  for (const p of [a, b]) await p.waitForFunction(() => S.wave === 1 && S.creeps.length > 0);

  await b.reload();                                                // Platz bleibt erhalten
  await b.waitForFunction(() => joined && me === 1 && S.wave === 1 && S.towers.length === 2);
  const tick = await b.evaluate(() => S.tick);
  for (const p of [a, b]) await p.waitForFunction(n => S.tick > n + 90, tick);   // mindestens eine Prüfsumme später
  for (const p of [a, b]) { assert.equal(await p.evaluate(() => net.desyncs), 0); assert.deepEqual(p.errors, []); }
});

test("Lobby warnt vor dem Einladungslink, wenn die Seite über localhost geöffnet ist", { skip }, async t => {
  const page = await open(t, base);
  for (const [host, warns] of [["127.0.0.1", true], ["localhost", true], ["spiel.localhost", false]]) {   // *.localhost führt in Chromium hierher, steht für jede andere Adresse
    await page.goto(base.replace("127.0.0.1", host));
    await page.click('[data-act="coop"]'); await page.fill("#iName", "Anna"); await page.click('[data-act="create"]'); await page.waitForSelector("#crew li");
    assert.equal(new URL(await page.inputValue("#iLink")).hostname, host);
    assert.equal(await page.locator("#local").count(), warns ? 1 : 0, host);
    if (warns) assert.match(await page.textContent("#local"), /nur auf diesem Computer/);
  }
  assert.deepEqual(page.errors, []);
});

// Startet eine Koop-Partie mit zwei Fenstern; der zweite Kontext kann ein Touch-Gerät sein
async function coop(t, touch = false) {
  const a = await open(t, base); await a.click('[data-act="coop"]'); await a.fill("#iName", "Anna"); await a.click('[data-act="create"]');
  const link = await a.inputValue("#iLink"), b = await open(t, link, touch), room = app.rooms.get(new URL(link).searchParams.get("raum"));
  await b.fill("#iName", "Ben"); await b.click('[data-act="join"]'); await a.waitForFunction(() => document.querySelectorAll("#crew li").length === 2);
  await a.click('[data-act="go"]'); for (const p of [a, b]) await p.waitForFunction(() => joined && document.getElementById("menu").hidden);
  return { a, b, room };
}
const camera = p => p.evaluate(() => ({ ...cam }));

test("Koop: Gäste sehen, warum Tempo und Pause nicht gehen", { skip }, async t => {
  const page = await open(t, base + "?raum=ZZZZZ"); await page.fill("#iName", "Ben"); await page.click('[data-act="join"]');
  await page.waitForFunction(() => document.getElementById("merr").textContent !== "");        // im Formular bleibt der Fehler dort
  assert.equal(await page.textContent("#log"), "");
  const { a, b } = await coop(t), log = text => b.waitForFunction(text => $("log").textContent.includes(text), text);
  await b.keyboard.press("g"); await log("Das Tempo bestimmt der Gastgeber.");
  await b.keyboard.press("p"); await log("Pausieren und fortsetzen kann nur der Gastgeber.");
  await b.evaluate(() => net.cmd({ c: "build", t: "pfeil", x: 0, y: 0 })); await b.waitForFunction(() => document.querySelectorAll("#log .bad").length === 3);   // abgelehnter Bau
  assert.equal(await b.isDisabled("#bSpeed"), true); assert.match(await b.getAttribute("#bSpeed", "title"), /Gastgeber/); assert.equal(await a.isDisabled("#bSpeed"), false);
  assert.deepEqual(a.errors, []); await a.close();                                               // Ben übernimmt
  await b.waitForFunction(() => !document.getElementById("bSpeed").disabled); assert.equal(await b.getAttribute("#bSpeed", "title"), "");
  await b.click("#bSpeed"); await b.waitForFunction(() => speed > 1);
  assert.deepEqual(b.errors, []);
});

test("Koop: Karte verschieben, zoomen, Übersichtskarte", { skip }, async t => {
  const { a, b } = await coop(t), start = await camera(a);
  assert.ok((await camera(b)).x > start.x, "jeder beginnt im eigenen Gebiet");
  await a.keyboard.down("ArrowRight"); await a.waitForFunction(x => cam.x > x + 1, start.x); await a.keyboard.up("ArrowRight");
  const stop = (await camera(a)).x; await a.waitForTimeout(200); assert.equal((await camera(a)).x, stop);
  await a.keyboard.press("h"); assert.deepEqual(await camera(a), start);
  // Mausrad: Das Feld unter dem Zeiger bleibt stehen
  const at = () => a.evaluate(() => cellAt({ clientX: 500, clientY: 350 })); await a.mouse.move(500, 350); const field = await at();
  await a.mouse.wheel(0, -100); await a.waitForFunction(() => cam.z === 3); const same = await at(); assert.ok(Math.abs(same.x - field.x) < 0.01 && Math.abs(same.y - field.y) < 0.01);
  const m = await a.locator("#mini").boundingBox(); await a.mouse.click(m.x + m.width * 0.5, m.y + m.height * 0.5);
  const mid = await camera(a); assert.ok(Math.abs(mid.x - 30) < 1 && Math.abs(mid.y - 16) < 1, JSON.stringify(mid));
  for (const p of [a, b]) assert.deepEqual(p.errors, []);
});

// Ausschnitt in die Kartenmitte, damit er sich in jede Richtung bewegen kann; Rand des Spielfelds in Bildpunkten
const middle = p => p.evaluate(() => { moveCam(W / 2, H / 2); const r = cv.getBoundingClientRect(); return { l: r.left, r: r.right - 1, t: r.top, b: r.bottom - 1, ...cam }; });

test("Koop: Mauszeiger am Rand verschiebt die Karte", { skip }, async t => {
  const { a } = await coop(t), rest = () => a.mouse.move(500, 350); await rest(); const f = await middle(a);
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    await rest(); const from = await middle(a);
    await a.mouse.move(dx < 0 ? f.l + 3 : dx > 0 ? f.r - 3 : 600, dy < 0 ? f.t + 3 : dy > 0 ? f.b - 3 : 350);
    await a.waitForFunction(([x, y]) => Math.hypot(cam.x - x, cam.y - y) > 0.5, [from.x, from.y]); await rest(); const to = await camera(a);
    assert.deepEqual([Math.sign(to.x - from.x), Math.sign(to.y - from.y)], [dx, dy]);
    await a.waitForTimeout(100); assert.deepEqual(await camera(a), to, "zurück im Feld steht die Karte");
  }
  // Je Sekunde gleich weit, egal wie viele Bilder der Rechner schafft; mit Pfeiltaste nicht schneller. Kurzes Überqueren des Rands zählt nicht
  await middle(a); await a.mouse.move(f.l + 3, 350);
  const way = await a.evaluate(() => { const run = (n, key) => { if (key) keysDown.add(key); moveCam(W / 2, H / 2); edgeTime = 1; const x = cam.x; for (let i = 0; i < n; i++) scrollCam(0.2 / n); keysDown.clear(); return x - cam.x; }; const out = [run(2), run(12), run(48), run(12, "ArrowLeft"), run(12, "ArrowRight")]; moveCam(W / 2, H / 2); edgeTime = 0; const x = cam.x; scrollCam(0.1); return [...out, x - cam.x]; });
  assert.ok(way[0] > 1, String(way)); for (const w of way.slice(1, 4)) assert.ok(Math.abs(w - way[0]) < 1e-6, String(way)); assert.deepEqual(way.slice(4), [0, 0]);

  // Nicht über Bedienelementen, außerhalb des Spielfelds, ohne Fenster im Vordergrund und bei offenem Menü
  const still = async (what, x, y, then) => { await rest(); const from = await middle(a); await a.mouse.move(x, y); if (then) { await then(); await middle(a); } await a.waitForTimeout(350); const to = await camera(a); assert.deepEqual([to.x, to.y], [from.x, from.y], what); };
  const over = (id, x, y) => a.evaluate(([id, x, y]) => { const r = $(id).getBoundingClientRect(); return x > r.left && x < r.right && y > r.top && y < r.bottom; }, [id, x, y]);
  const cast = await a.locator("#cast").boundingBox();
  for (const [id, x, y] of [["players", f.l + 40, f.t + 15], ["mini", f.r - 40, f.t + 15], ["dock", cast.x + 20, f.b - 13]]) { assert.ok(await over(id, x, y), id); await still(id, x, y); }
  await still("Konsole", 600, f.b + 10); await still("Kopfleiste", 600, f.t - 5);
  await still("Zeiger verlässt das Fenster", f.l + 3, 350, () => a.evaluate(() => cv.dispatchEvent(new PointerEvent("pointerleave"))));
  await still("anderes Fenster im Vordergrund", f.l + 3, 350, () => a.evaluate(() => { dispatchEvent(new Event("blur")); }));
  await still("Menü", f.l + 3, 350, () => a.keyboard.press("Escape")); assert.equal(await a.isVisible("#menu"), true);
  assert.deepEqual(a.errors, []);
});

test("Koop: Mit der linken Taste ziehen verschiebt die Karte, Klicks gelten beim Loslassen", { skip }, async t => {
  const { a, room } = await coop(t); room.sim.S.wave = 1; room.sim.S.players[0].gold = 9999; await a.evaluate(() => net.send({ m: "sync" })); await a.waitForFunction(() => S.wave === 1 && S.players[0].gold > 9000);
  const one = await build(a, "Q", "pfeil"), two = await build(a, "Q", "pfeil"); await build(a, "E", "kanone"); await a.waitForTimeout(450);
  const info = () => a.evaluate(() => ({ mode, casting, sel: sel && sel.id, group: group.length, towers: S.towers.length, cool: S.players[me].cool || 0 }));
  const pull = async (o, from = [600, 350]) => { await a.mouse.move(...from); await a.mouse.down(o); await a.mouse.move(from[0] - 60, from[1] - 40, { steps: 4 }); await a.mouse.up(o); };
  const moves = async (what, o, from) => { await middle(a); const cam0 = await camera(a), old = await info(); await pull(o, from); const cam1 = await camera(a); assert.ok(cam1.x > cam0.x + 1 && cam1.y > cam0.y + 0.5, what); await a.waitForTimeout(150); assert.deepEqual(await info(), old, what); };
  const home = () => a.evaluate(() => { goHome(); placeCam(); });

  await clickAt(a, one.x, one.y); assert.equal(await selected(a), "pfeil"); await moves("Auswahl bleibt"); await moves("mittlere Taste", { button: "middle" });
  await a.keyboard.press("q"); await moves("Bauen"); await a.keyboard.press("c"); assert.equal(await a.evaluate(() => casting), true); await moves("Zielwahl");
  // Rechts ziehen verschiebt nicht mehr, Rechtsklick bricht weiterhin ab
  await a.keyboard.press("q"); await middle(a); const stop = await camera(a); await pull({ button: "right" }); assert.deepEqual(await camera(a), stop);
  await a.keyboard.press("q"); await a.mouse.click(600, 350, { button: "right" }); assert.equal((await info()).mode, null);

  // Klick ohne Ziehen: erst beim Loslassen, mit etwas Zittern an der Stelle des Drückens
  await home(); await a.keyboard.press("q"); const spot = await free(a, "pfeil"); await a.mouse.move(spot.px, spot.py); await a.mouse.down(); await a.waitForTimeout(150); assert.equal((await info()).towers, 3);
  await a.mouse.move(spot.px + 3, spot.py + 1); await a.mouse.up(); await a.waitForFunction(({ x, y }) => S.towers.some(o => o.x === x && o.y === y), spot);
  // Abgebrochen, während die Taste gedrückt ist: nichts wird gebaut
  const next = await free(a, "pfeil");
  await a.mouse.move(next.px, next.py); await a.mouse.down(); await a.keyboard.press("Escape"); await a.mouse.up(); await a.waitForTimeout(150); assert.deepEqual([(await info()).towers, (await info()).mode], [4, null]);
  await a.mouse.down(); await a.keyboard.press("q"); await a.mouse.up(); await a.waitForTimeout(150); assert.deepEqual([(await info()).towers, (await info()).mode], [4, "pfeil"], "Bauen erst nach dem Drücken gewählt");
  // Linke Taste losgelassen, während die rechte noch gedrückt ist: Die Karte klebt nicht am Zeiger
  await a.mouse.down(); await a.mouse.down({ button: "right" }); await a.mouse.up(); const held = await camera(a); await a.mouse.move(next.px + 60, next.py + 40, { steps: 3 }); assert.deepEqual(await camera(a), held);
  await a.mouse.up({ button: "right" }); await a.waitForTimeout(150); assert.equal((await info()).towers, 4);
  await a.keyboard.press("Escape"); await a.evaluate(() => { if (inMenu) closeMenu(); });

  // Umschalt + ziehen markiert, auch mit Türmen anderer Art; Doppelklick markiert dieselbe Art und Stufe, aber nicht nach dem Ziehen
  const pts = await a.evaluate(() => { const own = S.towers, r = cv.getBoundingClientRect(), p = (x, y) => [r.left + (x * view.s + view.ox) / view.dpr, r.top + (y * view.s + view.oy) / view.dpr], xs = own.map(o => o.x), ys = own.map(o => o.y); return [p(Math.min(...xs) - 0.45, Math.min(...ys) - 0.45), p(Math.max(...xs) + 0.45, Math.max(...ys) + 0.45)]; });
  const same = await camera(a); await a.keyboard.down("Shift"); await a.mouse.move(...pts[0]); await a.mouse.down(); await a.mouse.move(...pts[1], { steps: 4 }); await a.mouse.up(); await a.keyboard.up("Shift");
  assert.equal((await info()).group, 4); assert.deepEqual(await camera(a), same);
  await a.keyboard.press("Escape"); await a.waitForTimeout(450); await a.mouse.dblclick(two.px, two.py); assert.equal((await info()).group, 3);
  await a.keyboard.press("Escape"); await a.mouse.click(two.px, two.py); await a.mouse.down({ clickCount: 2 }); await a.mouse.move(two.px + 60, two.py + 40, { steps: 4 }); await a.mouse.up({ clickCount: 2 }); assert.equal((await info()).group, 0);
  // Zauber wirkt beim Loslassen
  await a.keyboard.press("c"); await a.mouse.move(600, 350); await a.mouse.down(); await a.waitForTimeout(100); assert.equal((await info()).cool, 0); await a.mouse.up(); await a.waitForFunction(() => S.players[0].cool > 0);
  assert.deepEqual(a.errors, []);
});

test("Einzelspiel: Rahmen mit und ohne Umschalt, die Karte bleibt am Rand stehen", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); const one = await build(page, "Q", "pfeil"), two = await build(page, "Q", "pfeil"); await page.waitForTimeout(450);
  const look = () => page.evaluate(() => [view.s, view.ox, view.oy]), old = await look(), pad = 0.45 * old[0];
  for (const shift of [false, true]) {
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.move(Math.min(one.px, two.px) - pad, Math.min(one.py, two.py) - pad); await page.mouse.down(); await page.mouse.move(Math.max(one.px, two.px) + pad, Math.max(one.py, two.py) + pad, { steps: 4 }); await page.mouse.up();
    if (shift) await page.keyboard.up("Shift");
    assert.equal(await page.evaluate(() => group.length), 2, shift ? "mit Umschalt" : "ohne Umschalt"); await page.keyboard.press("Escape"); assert.equal(await page.evaluate(() => group.length), 0);
  }
  await page.keyboard.press("q"); await page.mouse.click(600, 350, { button: "right" }); assert.equal(await page.evaluate(() => mode), null);
  await page.mouse.move(2, 350); await page.waitForTimeout(350); assert.deepEqual(await look(), old); assert.deepEqual(page.errors, []);
});

test("Doppelklick markiert nur Türme derselben Art, Stufe und Spezialisierung", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await page.keyboard.press("p");
  const cells = [[4, 6, "pfeil", 0], [6, 6, "pfeil", 0], [8, 6, "pfeil", 1], [10, 6, "pfeil", 1], [12, 6, "pfeil", 2], [14, 6, "kanone", 1],
    [4, 8, "pfeil", 3], [6, 8, "pfeil", 3], [8, 8, "pfeil", 3, 0], [10, 8, "pfeil", 3, 0], [12, 8, "pfeil", 3, 1], [14, 8, "kanone", 3, 0], [4, 10], [6, 10]];
  await setWalls(page, cells);
  const at = (x, y) => page.evaluate(([x, y]) => { const r = cv.getBoundingClientRect(); return [r.left + (x * view.s + view.ox) / view.dpr, r.top + (y * view.s + view.oy) / view.dpr]; }, [x, y]);
  const marked = () => page.evaluate(() => (group.length ? group : isTower(sel) ? [sel] : []).map(o => `${o.x},${o.y}`).sort());
  const names = list => list.map(([x, y]) => `${x},${y}`).sort();
  for (const [x, y, type = "wall", lvl = 0, spec] of cells) {
    await page.mouse.dblclick(...await at(x, y));
    const same = cells.filter(([, , k = "wall", l = 0, s]) => k === type && l === lvl && s === spec);
    assert.deepEqual(await marked(), names(same), `${type}, Stufe ${lvl + 1}, Spezialisierung ${spec}`);
    await page.keyboard.press("Escape"); assert.deepEqual(await marked(), []);
  }
  // Der Rahmen nimmt weiterhin alle Arten und Stufen
  await page.mouse.move(...await at(3.5, 5.5)); await page.mouse.down(); await page.mouse.move(...await at(14.5, 10.5), { steps: 4 }); await page.mouse.up();
  assert.deepEqual(await marked(), names(cells));
  assert.deepEqual(page.errors, []);
});

test("Koop: Zoom gleitet zur nächsten Stufe, das Feld unter dem Zeiger bleibt stehen", { skip }, async t => {
  const { a } = await coop(t); await build(a, "Q", "pfeil"); await a.waitForFunction(() => sprites.size > 0);
  await a.mouse.move(500, 350); await a.evaluate(() => { window.sizes = []; const d = draw; draw = now => { d(now); sizes.push(view.s); }; });
  await a.mouse.wheel(0, -100); await a.waitForFunction(() => cam.z === 3 && Math.abs(view.s / view.b - 1) < 1e-9 && sizes.at(-1) > sizes[0] * 1.3);
  const seen = await a.evaluate(() => [...new Set(sizes)]); assert.ok(seen.length >= 4, `nur ${seen.length} Größen`); assert.deepEqual(seen, [...seen].sort((x, y) => x - y));
  // Übergang Bild für Bild bei 60 Bildern pro Sekunde, zwei Stufen direkt nacheinander
  const run = await a.evaluate(() => {
    const px = 700, py = 400, at = () => [(px - view.ox) / view.s, (py - view.oy) / view.s], from = at(), old = view.b, out = { step: 1, drift: 0, baked: 0, n: 0 };
    zoomCam(-1, px, py); for (let i = 0; i < 200 && zoom; i++) {
      if (i === 3) zoomCam(1, px, py);
      const s = view.s, b = view.b, z = at(); stepZoom(1 / 60); const q = at(); out.n++; out.step = Math.max(out.step, view.s / s, s / view.s); out.baked += +(view.b !== b);
      out.drift = Math.max(out.drift, Math.abs(q[0] - z[0]), Math.abs(q[1] - z[1]));
    }
    return { ...out, done: !zoom, home: Math.abs(view.b - old) < 1e-9 && Math.hypot(at()[0] - from[0], at()[1] - from[1]) < 0.01 };
  });
  assert.ok(run.done && run.n > 5 && run.n < 60, JSON.stringify(run)); assert.ok(run.step < 1.15 && run.drift < 0.01, JSON.stringify(run)); assert.ok(run.home && run.baked === 0, JSON.stringify(run));
  // Mitten im Übergang verschieben: Der neue Ausschnitt gilt, und die Bilder entstehen nur einmal neu
  const moved = await a.evaluate(() => { zoomCam(-1, 100, 100); stepZoom(1 / 60); moveCam(cam.x + 2, cam.y); const x = cam.x; let baked = 0; for (let i = 0; i < 200 && zoom; i++) { const b = view.b; stepZoom(1 / 60); baked += +(view.b !== b); } return { off: Math.abs(cam.x - x), baked }; });
  assert.ok(moved.off < 0.01 && moved.baked === 1, JSON.stringify(moved));
  // Beim Ziehen zoomen: Danach springt der Ausschnitt nicht
  await a.mouse.down(); await a.mouse.move(300, 300, { steps: 4 }); await a.mouse.wheel(0, -100); await a.waitForFunction(() => cam.z === 3 && !zoom);
  const held = await camera(a), size = await a.evaluate(() => view.s / view.dpr); await a.mouse.move(299, 300); assert.ok(Math.abs((await camera(a)).x - held.x) < 1.5 / size); await a.mouse.up();
  // Kartenwechsel mitten im Übergang, etwa zurück ins Einzelspiel
  assert.equal(await a.evaluate(() => { const old = S; zoomCam(-1); S = Object.assign(Object.create(Object.getPrototypeOf(old)), old, { map: 1 }); try { syncMap(); stepZoom(1 / 60); return zoom; } finally { S = old; syncMap(); } }), null);
  // „Bewegung reduzieren“ im Betriebssystem: ohne Übergang
  await a.emulateMedia({ reducedMotion: "reduce" }); await a.reload(); await a.waitForFunction(() => joined && cam && S.towers.length === 1);
  assert.deepEqual(await a.evaluate(() => { const s = view.s; zoomCam(1); return [zoom, view.s > s * 1.3, view.b === view.s]; }), [null, true, true]);
  assert.deepEqual(a.errors, []);
});

test("Koop: Beim Zoomen behalten Bäume, Felsen und Türme ihr Aussehen, bis die neuen Bilder fertig sind", { skip }, async t => {
  const { a } = await coop(t); await build(a, "E", "kanone");
  const ready = () => a.waitForFunction(() => { const px = "|" + Math.round(view.b); return !zoom && !waiting.length && painters.every(w => !w.jobs.length) && [...sprites.keys()].some(k => k.startsWith("rohr") && k.endsWith(px)); });
  await ready();
  // Zählt Ersatzbilder, die etwas anderes zeigen als das Bild davor: andere Baumart, anderer Fels, anders gedrehtes Rohr
  await a.evaluate(() => { window.odd = []; window.stand = 0; const p = pick; pick = (set, i, n, spec) => { const old = set.old, had = old && old[i], b = p(set, i, n, spec); if (set.field && had && b !== set[i]) { stand++; if (b !== had) odd.push(spec.name); } return b; }; });
  for (const [step, wait] of [[-1, 1], [-1, 1], [1, 1], [1, 0], [1, 0], [-1, 1]]) { await a.evaluate(s => { zoomCam(s); while (zoom) stepZoom(1 / 60); goHome(); placeCam(); }, step); if (wait) await ready(); else await a.waitForTimeout(20); }
  const { odd, stand } = await a.evaluate(() => ({ odd, stand })); assert.ok(stand > 0, "kein Ersatzbild gebraucht, der Test prüft nichts"); assert.deepEqual([...new Set(odd)], []);
  // Zweimal kurz nacheinander: Bilder, die in der Zwischengröße noch nicht fertig waren, bleiben aus der Größe davor erhalten
  const kept = await a.evaluate(() => { const all = () => new Set([...sprites].filter(([, s]) => s.field).flatMap(([k, s]) => Object.keys(s).filter(i => s[i] && i >= 0).map(i => k.slice(0, k.lastIndexOf("|")) + "#" + i))), had = all();
    for (const z of [1, 3]) { cam.z = z; placeCam(); draw(performance.now()); } const now = new Set([...stale].flatMap(([k, s]) => Object.keys(s).filter(i => s[i] && i >= 0).map(i => k + "#" + i))); return [...had].filter(k => !now.has(k)); });
  assert.deepEqual(kept, []); assert.deepEqual(a.errors, []);
});

test("Escape: erst abbrechen, dann Menü öffnen und schließen", { skip }, async t => {
  const page = await open(t, base), esc = p => p.keyboard.press("Escape"), menu = p => p.isVisible("#menu"), shows = async (p, text) => { assert.ok(await menu(p)); assert.match(await p.textContent("#sheet"), text); };
  await esc(page); await shows(page, /Aus dem Portal/);                                          // Startmenü: nichts passiert
  await page.click('[data-act="coop"]'); await page.focus('[data-act="create"]'); await esc(page); await shows(page, /Raumcode/); await page.click('[data-act="main"]');
  await page.click('[data-diff="normal"]'); const spot = await build(page, "Q", "pfeil"); assert.equal(await menu(page), false, "Bauen abgebrochen");
  await page.waitForTimeout(450); await page.mouse.click(spot.px, spot.py); assert.equal(await selected(page), "pfeil");
  await esc(page); assert.deepEqual([await selected(page), await menu(page)], [null, false]);
  await page.evaluate(() => { const o = S.towers[0]; mark([o, o]); }); await esc(page); assert.deepEqual([await page.evaluate(() => group.length), await menu(page)], [0, false]);
  await esc(page); await shows(page, /Weiterspielen/); await esc(page); assert.equal(await menu(page), false);
  await page.evaluate(() => { S.lives = 0; S.over = true; finish(false); }); await esc(page); await shows(page, /Das Tor ist gefallen/);
  assert.deepEqual(page.errors, []);

  const a = await open(t, base); await a.click('[data-act="coop"]'); await a.fill("#iName", "Anna"); await a.click('[data-act="create"]');
  const link = await a.inputValue("#iLink"), b = await open(t, link), room = app.rooms.get(new URL(link).searchParams.get("raum"));
  await b.fill("#iName", "Ben"); await b.click('[data-act="join"]'); await a.waitForFunction(() => document.querySelectorAll("#crew li").length === 2);
  await a.focus('[data-act="go"]'); await esc(a); await shows(a, /Lobby/); assert.equal(await a.evaluate(() => net.on), true);
  await a.click('[data-act="go"]'); for (const p of [a, b]) await p.waitForFunction(() => joined && $("menu").hidden);
  room.sim.S.wave = 1; await a.evaluate(() => net.send({ m: "sync" })); await a.waitForFunction(() => S.wave === 1);
  await a.evaluate(() => { casting = true; }); await esc(a); assert.deepEqual([await a.evaluate(() => casting), await menu(a)], [false, false]);
  for (const p of [a, b]) { await esc(p); await shows(p, /Partie verlassen/); await esc(p); assert.equal(await menu(p), false); }
  await a.waitForTimeout(600);                                      // der Server schickt den Stand höchstens alle 500 ms
  room.sim.S.lives = 0; room.sim.S.over = true; await a.evaluate(() => net.send({ m: "sync" })); await a.waitForFunction(() => menuView === "result"); await esc(a); await shows(a, /Das Tor ist gefallen/);
  assert.deepEqual(a.errors, []);
});

test("Voller Raum mit zwölf Spielern: Lobby, Plätze tauschen, Spielerleiste, Gold schicken, Pause", { skip }, async t => {
  const a = await open(t, base); await a.click('[data-act="coop"]'); await a.fill("#iName", "Anna"); await a.click('[data-act="create"]');
  const code = new URL(await a.inputValue("#iLink")).searchParams.get("raum"), room = app.rooms.get(code), b = await open(t, base + "?raum=" + code);
  await b.fill("#iName", "Ben"); await b.click('[data-act="join"]'); await a.waitForFunction(() => document.querySelectorAll("#crew li").length === 2);
  const { WebSocket } = require("ws"), mates = [];
  for (let i = 3; i <= 12; i++) { const w = new WebSocket(base.replace("http", "ws") + "ws"); mates.push(w); await new Promise(r => w.on("open", r)); w.send(JSON.stringify({ m: "join", v: require("../sim.js").SIM_VERSION, code, name: `Mitspielerin ${i}` })); await a.waitForFunction(n => document.querySelectorAll("#crew li").length === n, i); }
  t.after(() => mates.forEach(w => w.terminate()));
  assert.match(await a.textContent("#sheet"), /Dämmerheide/);
  for (const [width, height] of [[1920, 950], [1366, 625], [1280, 580], [1280, 860]]) { await a.setViewportSize({ width, height }); const [top, bottom] = await a.evaluate(() => { const r = $("sheet").getBoundingClientRect(); return [r.top, r.bottom]; }); assert.ok(top >= 0 && bottom <= height, `Lobby bei ${width}×${height}: ${top} bis ${bottom}`); }
  await a.selectOption('select[data-swap="1"]', "9"); await b.waitForFunction(() => net.room.you === 9); assert.equal(await b.locator("#crew select").count(), 0);
  await a.selectOption('select[data-swap="9"]', "1"); await b.waitForFunction(() => net.room.you === 1);
  await a.click('[data-act="go"]'); for (const p of [a, b]) await p.waitForFunction(() => joined && S.players.length === 12 && $("menu").hidden && terrain);
  for (const p of [a, b]) for (const [width, height] of [[1280, 860], [1280, 580], [1920, 950]]) {       // Leiste, Übersichtskarte und Spielfeld kommen sich nicht in die Quere
    await p.setViewportSize({ width, height }); await p.waitForTimeout(200);
    const [bar, mini, stage] = await p.evaluate(() => ["players", "mini", "stage"].map(i => { const r = $(i).getBoundingClientRect(); return { l: r.left, r: r.right, h: r.height }; }));
    assert.ok(bar.r <= mini.l && bar.h < stage.h * 0.4 && mini.h < stage.h * 0.75, JSON.stringify({ width, height, bar, mini, stage }));
  }
  await a.setViewportSize({ width: 1280, height: 860 });
  await a.click('#players [data-open="1"]'); await a.click('#players [data-to="1"][data-gold="100"]'); await b.waitForFunction(() => S.players[1].gold === 295); assert.equal(room.sim.S.players[0].gold, 95);
  await build(a, "Q", "pfeil"); assert.equal(await b.isDisabled("#bPause"), true); await a.click("#bPause"); await b.waitForFunction(() => paused);
  assert.match(await a.textContent("#next"), /0\/7/);
  for (const p of [a, b]) { assert.equal(await p.evaluate(() => net.desyncs), 0); assert.deepEqual(p.errors, []); }
});

test("Grafik: umschalten, merken, bei Ruckeln selbst vereinfachen", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await build(page, "Q", "pfeil");
  const label = () => page.textContent("#bGfx"), idle = () => page.waitForFunction(() => !painters.some(w => w.jobs.length)), stutter = () => page.evaluate(() => { simple = false; maxDpr = 1; slow = 3; });
  await page.evaluate(() => { gfx = "voll"; cycleGfx(); }); assert.match(await label(), /^Grafik: Auto/);
  await idle(); await stutter(); await page.waitForFunction(() => simple); await page.waitForFunction(() => /einfache Grafik/.test(document.getElementById("log").textContent));
  await page.waitForFunction(() => document.getElementById("bGfx").textContent === "Grafik: Auto (einfach)");
  await page.click("#bGfx"); assert.equal(await label(), "Grafik: Einfach"); assert.equal(await page.evaluate(() => simple), true);
  await page.reload(); assert.equal(await label(), "Grafik: Einfach"); assert.equal(await page.evaluate(() => simple), true);
  await page.click('[data-act="load"]'); await page.waitForFunction(() => S.towers.length === 1 && [...arts.keys()].some(k => k.startsWith("turmpfeil")));
  await page.click("#bGfx"); assert.equal(await label(), "Grafik: Voll");
  await idle(); await stutter(); await page.evaluate(() => new Promise(r => { let n = 0; const f = () => ++n < 5 ? requestAnimationFrame(f) : r(); f(); })); assert.equal(await page.evaluate(() => simple), false);
  assert.deepEqual(page.errors, []);
});

// Hält die Schleife der Seite an und füttert die Automatik mit erfundenen Bildzeiten, damit das Tempo des Rechners keine Rolle spielt.
// run(Sekunden, Bilder pro Sekunde) liefert danach [einfache Grafik, Auflösung, Wechsel nach unten]
async function fakeFrames(page) {
  await page.evaluate(() => new Promise(r => { const raf = requestAnimationFrame; window.requestAnimationFrame = f => f === frame ? (r(), 0) : raf(f); }));
  const idle = () => page.waitForFunction(() => !waiting.length && !painters.some(w => w.jobs.length)); await idle();
  await page.evaluate(() => { slow = calm = settle = since = drops = 0; maxDpr = TOP_DPR; simple = false; resize(); });
  return async (seconds, fps) => { await idle(); return page.evaluate(([n, gap]) => { for (let i = 0; i < n; i++) tuneGfx(gap); ui(true); return [simple, view.dpr, drops]; }, [Math.round(seconds * fps), 1 / fps]); };
}

test("Grafik: Auto kehrt stufenweise zurück, wenn es wieder flüssig läuft", { skip }, async t => {
  const page = await open(t, base, false, 2); await page.click('[data-diff="normal"]'); await page.evaluate(() => { gfx = "auto"; });
  const run = await fakeFrames(page), label = () => page.textContent("#bGfx");
  assert.deepEqual(await run(2.5, 20), [false, 1.5, 1]); assert.deepEqual(await run(2.5, 20), [false, 1, 2]); assert.deepEqual(await run(2.5, 20), [true, 1, 3]);
  assert.equal(await label(), "Grafik: Auto (einfach)");

  // Kurze gute Phasen zwischen dem Ruckeln und Bildraten knapp über der unteren Grenze genügen nicht
  for (let i = 0; i < 4; i++) { assert.equal((await run(8, 60))[0], true); assert.equal((await run(1, 20))[0], true); }
  assert.equal((await run(60, 40))[0], true);
  // Menü, Pause und verdecktes Fenster zählen nicht mit
  await page.evaluate(() => { calm = 0; paused = true; }); await run(60, 60); await page.evaluate(() => { paused = false; inMenu = true; }); await run(60, 60); await page.evaluate(() => { inMenu = false; }); await run(60, 1);
  assert.deepEqual(await page.evaluate(() => [simple, calm]), [true, 0]);

  // Erst die volle Grafik, dann die Auflösung, immer nur eine Stufe; ein einzelnes langsames Bild stört nicht
  await run(6, 60); await run(0.05, 20);
  assert.deepEqual(await run(7, 60), [false, 1, 3]); assert.equal(await label(), "Grafik: Auto");
  assert.deepEqual(await run(8, 60), [false, 1.5, 3]); assert.deepEqual(await run(11, 60), [false, 2, 3]); assert.deepEqual(await run(60, 60), [false, 2, 3]);
  assert.deepEqual(page.errors, []);
});

test("Grafik: Auto wartet nach vielen Fehlversuchen Minuten, Neuberechnen der Bilder ist kein Fehlversuch", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await page.evaluate(() => { gfx = "auto"; });
  const run = await fakeFrames(page), lines = () => page.evaluate(() => logLines.filter(l => /einfache Grafik/.test(l.text)).length);
  assert.deepEqual(await run(2.5, 20), [true, 1, 1]); assert.equal(await lines(), 1);
  assert.deepEqual(await run(13, 60), [false, 1, 1]);
  assert.deepEqual(await run(2.5, 20), [false, 1, 1], "Ruckeln direkt nach dem Wechsel");
  // Solange die Maler arbeiten, zählt Ruckeln gar nicht
  assert.deepEqual(await page.evaluate(() => { const [w] = painters; if (w) w.jobs.push({}); for (let i = 0; w && i < 200; i++) tuneGfx(0.05); if (w) w.jobs.pop(); slow = 0; return [simple, drops]; }), [false, 1]);
  for (let n = 2; n <= 5; n++) { assert.deepEqual(await run(6, 20), [true, 1, n]); if (n < 5) assert.deepEqual(await run(13, 60), [false, 1, n]); }
  assert.equal(await lines(), 1, "die Meldung kommt nur einmal");
  assert.deepEqual(await run(200, 60), [true, 1, 5]); assert.deepEqual(await run(110, 60), [false, 1, 5]);
  assert.deepEqual(await run(6, 20), [true, 1, 6]); assert.deepEqual(await run(200, 60), [true, 1, 6]);
  assert.deepEqual(page.errors, []);
});

test("Grafik: „Einfach“ und „Voll“ bleiben fest", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); const run = await fakeFrames(page);
  await page.evaluate(() => { gfx = "auto"; cycleGfx(); }); assert.equal(await page.textContent("#bGfx"), "Grafik: Einfach");
  assert.deepEqual(await run(400, 60), [true, 1, 0]);
  await page.click("#bGfx"); assert.equal(await page.textContent("#bGfx"), "Grafik: Voll"); assert.deepEqual(await run(30, 20), [false, 1, 0]);
  await page.click("#bGfx"); assert.deepEqual(await run(1, 20), [false, 1, 0], "das Ruckeln von vorher zählt nicht mehr");
  assert.match(await page.getAttribute("#bGfx", "title"), /zurück/); assert.deepEqual(page.errors, []);
});

test("Koop: Ringe folgen Stufe und Besitzer, auch herausgezoomt", { skip }, async t => {
  const { a, room } = await coop(t); await build(a, "Q", "pfeil");
  const has = k => a.waitForFunction(k => arts.has(k), k);
  // Auf dem Server ändern und den Stand holen: Nur im Browser geändert, setzt ihn die nächste Prüfsumme wieder zurück
  const change = async o => { Object.assign(room.sim.S.towers[0], o); await a.evaluate(() => net.send({ m: "sync" })); };
  const [mine, shared] = await a.evaluate(() => [PCOL[0], SHARED]); await has(`besitzer${mine}`);
  await change({ lvl: 2 }); await has("punkte2"); await change({ owner: -1 }); await has(`besitzer${shared}`);
  await a.setViewportSize({ width: 1000, height: 500 }); await a.evaluate(() => { cam.z = 0; placeCam(); }); await a.waitForFunction(() => view.s / view.dpr < COARSE);
  await has(`boden2|${shared}`); await a.waitForFunction(() => [...arts.keys()].some(k => k.startsWith("turmpfeil2|")));
  assert.deepEqual(a.errors, []);
});

test("Koop: Palisaden verschiedener Spieler verbinden sich, die Ringe zeigen den Besitzer", { skip }, async t => {
  const { a, b, room } = await coop(t), spot = await free(a, "wall");
  const cols = await a.evaluate(() => [PCOL[0], PCOL[1]]), R = room.sim.S, W = room.sim.map.land[0].length;
  for (const [owner, x] of [[0, spot.x], [1, spot.x + 1]]) { const o = { id: R.nextId++, owner, type: "wall", x, y: spot.y, lvl: 0, cd: 0, ang: -Math.PI / 2, kills: 0, spent: 5, aim: "first", kick: 0 }; R.towers.push(o); R.grid[spot.y * W + x] = o; }
  for (const p of [a, b]) { await p.evaluate(() => net.send({ m: "sync" })); await p.waitForFunction(() => S.towers.length === 2); }
  await shows(a, spot.x, spot.y, 2); await shows(a, spot.x + 1, spot.y, 8); for (const c of cols) await a.waitForFunction(k => arts.has(k), `besitzer${c}`);
  for (const p of [a, b]) assert.deepEqual(p.errors, []);
});

test("Koop: Turm voll ausbauen und spezialisieren", { skip }, async t => {
  const { a, b, room } = await coop(t); room.sim.S.players[0].gold = 9999; room.sim.S.players[0].wood = 9;
  for (const p of [a, b]) { await p.evaluate(() => net.send({ m: "sync" })); await p.waitForFunction(() => S.players[0].gold > 9000); await p.evaluate(() => { net.desyncs = 0; }); }   // das Geschenk selbst ist eine Abweichung
  const spot = await build(a, "Q", "pfeil"); await a.mouse.click(spot.px, spot.py);
  for (let l = 1; l < 4; l++) { await a.keyboard.press("u"); await a.waitForFunction(l => S.towers[0].lvl === l, l); }
  await a.click('#card button[aria-label="Scharfschütze (2)"]');
  for (const p of [a, b]) await p.waitForFunction(() => S.towers[0].spec === 1);
  await a.waitForFunction(() => /Scharfschütze/.test(document.getElementById("stats").textContent));
  assert.equal(await a.locator('#card button[aria-label^="Salve"]').count(), 0);
  for (const p of [a, b]) { assert.equal(await p.evaluate(() => net.desyncs), 0); assert.deepEqual(p.errors, []); }
});

// Klickt sechsmal schnell auf dieselbe Stelle, an der „Aufwerten“ zuerst liegt
async function hammerUpgrade(page) {
  const r = await page.locator('#card button[aria-label^="Aufwerten"]').boundingBox(), at = [r.x + r.width / 2, r.y + r.height / 2];
  for (let i = 0; i < 6; i++) { const lvl = await page.evaluate(() => S.towers.at(-1)?.lvl); await page.mouse.click(...at); if (lvl < 3) await page.waitForFunction(l => S.towers.at(-1).lvl > l, lvl); }
  await page.waitForTimeout(200);                                   // im Koop: Antwort des Servers abwarten
}
// Plätze der Befehle in der Karte, zum Beispiel { U: "0,0", V: "130,65" }
const places = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#card button")].map(b => [b.querySelector(".key").textContent, `${b.offsetLeft},${b.offsetTop}`])));

test("Befehlskarte: Wiederholtes Aufwerten verkauft und spezialisiert nie", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await page.evaluate(() => { S.players[me].gold = 1e5; S.players[me].wood = 99; });
  const types = await page.evaluate(() => TYPES.filter(k => !TOWERS[k].wall).map(k => [TOWERS[k].key, k]));
  assert.ok(types.some(([, k]) => k === "klinge"));
  for (const [key, type] of types) {
    const { x, y } = await build(page, key, type), count = (await state(page)).towers.length; await page.waitForTimeout(450); await clickAt(page, x, y);
    const before = await places(page); await hammerUpgrade(page);
    const { towers } = await state(page); assert.equal(towers.length, count, `${type} verkauft`); assert.equal(towers.at(-1)[3], 3, type);
    const { U, ...rest } = before; assert.deepEqual(await places(page), rest, `${type}: Knöpfe verrutscht`);
  }
  // Mehrere markierte Türme: dieselben Plätze
  const single = await places(page); await page.evaluate(() => { mark(S.towers.filter(myTower)); ui(true); }); assert.equal((await places(page)).V, single.V);
  assert.deepEqual(page.errors, []);

  const { a, room } = await coop(t); room.sim.S.players[0].gold = 9999; room.sim.S.players[0].wood = 9;
  await a.evaluate(() => net.send({ m: "sync" })); await a.waitForFunction(() => S.players[0].gold > 9000);
  const spot = await build(a, "Q", "pfeil"); await a.waitForTimeout(450); await a.mouse.click(spot.px, spot.py);
  const start = await places(a); await hammerUpgrade(a);
  assert.deepEqual(await a.evaluate(() => S.towers.map(o => [o.lvl, o.spec])), [[3, undefined]]);
  const top = await places(a); assert.ok(top[1] && top[2]); for (const k of ["T", "V", "Esc"]) assert.equal(top[k], start[k], k);
  await a.click('#card button[aria-label="Salve (1)"]'); await a.waitForFunction(() => S.towers[0].spec === 0); await a.waitForFunction(() => !document.querySelector('#card button[aria-label^="Salve"]'));
  const { 1: s1, 2: s2, ...done } = top; assert.deepEqual(await places(a), done);
  assert.deepEqual(a.errors, []);
});

test("Verkaufen: Rückfrage nur bei aufgewerteten Türmen", { skip }, async t => {
  const page = await open(t, base); await page.click('[data-diff="normal"]'); await page.evaluate(() => { S.players[me].gold = 9999; });
  const wallKey = await page.evaluate(() => TOWERS.wall.key), count = async () => (await state(page)).towers.length, pick = async s => { await clickAt(page, s.x, s.y); await page.waitForFunction(({ x, y }) => sel && sel.x === x && sel.y === y, s); };
  // Stufe 1 und Palisaden: sofort
  for (const [key, type] of [["Q", "pfeil"], [wallKey, "wall"]]) { const s = await build(page, key, type); await page.waitForTimeout(450); await pick(s); await page.keyboard.press("v"); assert.equal(await count(), 0, type); }
  const one = await build(page, "Q", "pfeil"), two = await build(page, "Q", "pfeil"); await page.waitForTimeout(450);
  for (const s of [one, two]) { await pick(s); await page.keyboard.press("u"); }
  await page.keyboard.press("v"); assert.equal(await count(), 2); assert.match(await page.textContent("#log"), /Noch einmal V: .*Gold/);
  await pick(one); await page.keyboard.press("v"); assert.equal(await count(), 2, "anderer Turm: neue Rückfrage");
  await pick(two); await pick(one); await page.keyboard.press("v"); assert.equal(await count(), 2, "zurückgewechselt: neue Rückfrage");
  await page.keyboard.press("u"); await page.keyboard.press("v"); assert.equal(await count(), 2, "aufgewertet: neuer Preis, neue Rückfrage");
  await page.evaluate(() => { const now = performance.now.bind(performance); performance.now = () => now() + 4100; });
  await page.keyboard.press("v"); assert.equal(await count(), 2, "nach 4 Sekunden abgelaufen");
  const sell = '#card button[aria-label="Verkaufen (V)"]'; await page.hover(sell); assert.match(await page.textContent("#tip"), /zweimal/);
  await page.click(sell); assert.equal(await count(), 1);
  await pick(two); await page.click(sell); assert.equal(await count(), 1); await page.click(sell); assert.equal(await count(), 0);
  assert.deepEqual(page.errors, []);
});

test("Koop: Zauber wählen und wirken, über eine Prüfung abstimmen", { skip }, async t => {
  const a = await open(t, base); await a.click('[data-act="coop"]'); await a.fill("#iName", "Anna"); await a.click('[data-act="create"]');
  const link = await a.inputValue("#iLink"), b = await open(t, link), room = app.rooms.get(new URL(link).searchParams.get("raum")), shots = process.env.SHOTS;
  await b.fill("#iName", "Ben"); await b.click('[data-act="join"]'); await a.waitForFunction(() => document.querySelectorAll("#crew li").length === 2);
  await a.selectOption("#iSpell", "meteor"); await b.selectOption("#iSpell", "gold");
  for (const p of [a, b]) await p.waitForFunction(() => [...document.querySelectorAll("#crew .spell")].map(e => e.textContent).join() === "Meteor,Gold");
  if (shots) await a.screenshot({ path: shots + "/lobby.png" });
  await a.click('[data-act="go"]'); for (const p of [a, b]) await p.waitForFunction(() => joined && $("menu").hidden);
  assert.match(await a.textContent("#cast"), /Meteor.*ab Welle 1/); room.sim.S.wave = 4; room.sim.S.lives = 1e6;
  for (const p of [a, b]) { await p.evaluate(() => net.send({ m: "sync" })); await p.waitForFunction(() => S.wave === 4); await p.evaluate(() => { net.desyncs = 0; }); }
  await a.keyboard.press("n"); await b.keyboard.press("n"); for (const p of [a, b]) await p.waitForFunction(() => S.vote && S.creeps.length);
  // Meteor: Escape bricht die Zielwahl ab, der Klick wirkt ihn
  await a.mouse.move(500, 350); await a.keyboard.press("c"); assert.equal(await a.evaluate(() => casting), true); await a.keyboard.press("Escape"); assert.equal(await a.evaluate(() => casting), false);
  await a.keyboard.press("c"); await a.waitForTimeout(100); if (shots) await a.screenshot({ path: shots + "/ziel.png" }); await a.mouse.click(500, 350); for (const p of [a, b]) await p.waitForFunction(() => S.players[0].cool > 0);
  if (shots) await a.screenshot({ path: shots + "/meteor.png" });
  await b.waitForFunction(() => /Anna wirkt Meteor/.test($("log").textContent)); await a.waitForFunction(() => /noch \d+ s/.test($("cast").textContent)); assert.equal(await a.evaluate(() => casting), false);
  await b.click("#cast"); await a.waitForFunction(() => /Ben wirkt Goldregen/.test($("log").textContent));
  // Stimmen: für alle sichtbar, änderbar; die Vorschau zeigt die führende Prüfung
  await a.click('[data-vote="1"]'); await b.click('[data-vote="2"]'); await a.waitForFunction(() => document.querySelector('[data-vote="2"] .dot')); await b.click('[data-vote="1"]');
  for (const p of [a, b]) { await p.waitForFunction(() => document.querySelectorAll('[data-vote="1"] .dot').length === 2); assert.equal(await p.locator("#waveList .trial").count(), 4); }
  for (const [width, height] of [[1280, 580], [1366, 625], [1280, 860]]) {
    await a.setViewportSize({ width, height }); await a.waitForTimeout(200); if (shots) await a.screenshot({ path: `${shots}/wahl${height}.png` });
    const [dock, players, stage, mini] = await a.evaluate(() => ["dock", "players", "stage", "mini"].map(i => { const r = $(i).getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left }; }));
    assert.ok(dock.t > players.b && dock.t > mini.b && dock.b <= stage.b && dock.l > 0, JSON.stringify({ height, dock, players, stage, mini }));
  }
  await a.click('#bSpeed'); await a.click('#bSpeed'); await a.waitForFunction(() => !S.spawn); await a.keyboard.press("n"); await b.keyboard.press("n");
  for (const p of [a, b]) { await p.waitForFunction(() => S.wave === 6 && S.trials.length === 1 && $("vote").hidden); await p.waitForFunction(() => /noch 4 Wellen/.test($("trials").textContent)); }
  await b.reload(); await b.waitForFunction(() => joined && me === 1 && S.trials.length === 1 && S.players[0].cool > 0);
  const tick = await b.evaluate(() => S.tick); for (const p of [a, b]) await p.waitForFunction(n => S.tick > n + 90, tick);
  if (shots) await b.screenshot({ path: shots + "/pruefung.png" });
  for (const p of [a, b]) { assert.equal(await p.evaluate(() => net.desyncs), 0); assert.deepEqual(p.errors, []); }
});

test("Koop: Zauber, Türme und Markierungen aus einem langen Bild halten die Darstellung nicht an", { skip }, async t => {
  const { a, b, room } = await coop(t); room.sim.S.wave = 4;
  for (const p of [a, b]) { await p.evaluate(() => net.send({ m: "sync" })); await p.waitForFunction(() => S.wave === 4); await p.evaluate(() => { net.desyncs = 0; }); }   // der Eingriff selbst ist eine Abweichung
  // Aktionen treffen erst ein, nachdem das laufende Bild schon 300 ms gerechnet hat. stretch: stärkste Verzerrung wachsender Türme
  await a.evaluate(() => {
    const apply = sim.apply, scale = ctx.scale; window.late = []; window.stretch = 0;
    sim.apply = (p, c) => { for (const end = performance.now() + 300; performance.now() < end;); miniT = 0; late.push(c.c); return apply(p, c); };
    ctx.scale = (x, y) => { stretch = Math.max(stretch, x); return scale.call(ctx, x, y); };
  });
  const runs = async (what, n) => {
    await a.waitForFunction(n => late.length >= n, n); const from = await a.evaluate(() => last);
    await a.waitForFunction(from => last > from + 200, from, { timeout: 5000 }).catch(() => assert.fail(`${what}: Die Schleife steht. ${a.errors}`));
  };
  await b.evaluate(() => { const [x, y] = LANES[me].points[0]; net.cmd({ c: "cast", x: Math.round(x), y: Math.round(y) }); }); await runs("Zauber", 1);
  assert.deepEqual(await a.evaluate(() => [late[0], S.players[1].cool > 0]), ["cast", true]);
  await a.evaluate(() => { stretch = 0; });
  const spot = await b.evaluate(() => { for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (!sim.checkBuild(me, "pfeil", x, y).err) return { x, y }; });
  await a.evaluate(({ x, y }) => { moveCam(x, y); }, spot); await b.evaluate(({ x, y }) => net.cmd({ c: "build", t: "pfeil", x, y }), spot); await runs("Turm", 2);
  assert.ok(await a.evaluate(({ x, y }) => S.towers.some(t => t.x === x && t.y === y), spot)); const stretch = await a.evaluate(() => stretch); assert.ok(stretch > 1 && stretch <= 2, `Turm verzerrt: ${stretch}`);

  // Markierung eines Mitspielers, jünger als das Bild: sieht aus wie gerade gesetzt, im Spielfeld und auf der Übersichtskarte
  await a.evaluate(() => { pings = []; }); await b.evaluate(() => net.send({ m: "ping", x: 9, y: 9 })); await a.waitForFunction(() => pings.length === 1);
  const radii = await a.evaluate(() => {
    const p = pings[0], g = $("mini").getContext("2d"), seen = []; pings = [p]; miniT = -1e9;
    for (const c of [ctx, g]) c.arc = (x, y, r, ...rest) => { if (x === p.x && y === p.y) seen.push(r); CanvasRenderingContext2D.prototype.arc.call(c, x, y, Math.abs(r), ...rest); };
    drawMates(p.t - 300, 0); drawMini(p.t - 300); delete ctx.arc; delete g.arc; return seen;
  });
  assert.deepEqual(radii, [0.2, 0.7, 1]);
  for (const p of [a, b]) { assert.equal(await p.evaluate(() => net.desyncs), 0); assert.deepEqual(p.errors, []); }
});

test("Koop auf dem Touch-Gerät: ziehen verschiebt, antippen baut", { skip }, async t => {
  const { b } = await coop(t, true), cdp = await b.context().newCDPSession(b), touch = (type, ...p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p.map(([x, y], id) => ({ x, y, id })) });
  const before = await camera(b); await b.keyboard.press("q");
  await touch("touchStart", [500, 350]); for (let i = 1; i < 6; i++) await touch("touchMove", [500 + i * 30, 350]); await touch("touchEnd");
  assert.ok((await camera(b)).x < before.x - 1); assert.equal(await b.evaluate(() => S.towers.length), 0);
  await touch("touchStart", [450, 350], [550, 350]); for (let i = 1; i < 8; i++) await touch("touchMove", [450 - i * 10, 350], [550 + i * 10, 350]); await touch("touchEnd");
  assert.ok((await camera(b)).z > before.z);
  // Langes Drücken meldet der Browser als Rechtsklick, das Bauen läuft trotzdem weiter
  await touch("touchStart", [500, 350]); await b.evaluate(() => cv.dispatchEvent(new MouseEvent("contextmenu", { cancelable: true }))); await touch("touchMove", [540, 350]); await touch("touchEnd"); assert.equal(await b.evaluate(() => mode), "pfeil");
  const spot = await free(b, "pfeil"); await touch("touchStart", [spot.px, spot.py]); await touch("touchEnd"); await b.waitForFunction(() => S.towers.length === 1);
  assert.deepEqual(b.errors, []);
});

test("Menüs passen bei Laptopgrößen ganz ins Fenster, auch mit altem Spielstand", { skip }, async t => {
  const page = await open(t, base), sizes = [[1920, 950], [1536, 730], [1440, 760], [1366, 625], [1280, 580], [1280, 520]];
  const fits = async what => { for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const [top, bottom, inner, outer, hit] = await page.evaluate(() => { const r = $("sheet").getBoundingClientRect(), b = [...$("sheet").querySelectorAll("button")].pop(), q = b.getBoundingClientRect(); return [r.top, r.bottom, $("menu").scrollHeight, $("menu").clientHeight, b.contains(document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2))]; });
    assert.ok(top >= 0 && bottom <= height && inner <= outer && hit, `${what} bei ${width}×${height}: ${Math.round(top)} bis ${Math.round(bottom)}`);
  } };
  await fits("Startmenü");
  await page.setViewportSize({ width: 1280, height: 860 }); await page.click('[data-diff="normal"]'); await build(page, "Q", "pfeil");
  await page.evaluate(() => store.set("-bests", { leicht: 30, normal: 24, schwer: 12 }));
  await page.click("#bMenu"); await fits("Menü im laufenden Spiel");
  await page.reload(); await page.waitForSelector('[data-act="load"]'); await fits("Startmenü mit altem Spiel");
  await page.evaluate(() => { store.set("-kampagne", { won: levelKeys }); const s = createSim(); s.reset("normal", 1, { level: "spinnenschlucht" }); s.S.wave = 9; store.set("-level", s.saveData()); });
  await page.reload(); await page.waitForSelector('[data-act="load"]'); await fits("Startmenü mit beiden Spielständen"); await page.click('[data-act="campaign"]'); await fits("Levelkarte");
  await page.evaluate(() => { start("normal", "waldrand"); wonSet.clear(); store.set("-kampagne", null); S.over = S.won = true; finish(true); }); await fits("Level gewonnen");
  await page.evaluate(() => { start("normal"); S.over = S.won = true; S.wave = 30; finish(true); }); await fits("Schnelles Spiel gewonnen"); await page.click('[data-act="main"]');
  await page.click('[data-act="campaign"]'); await page.click('[data-act="main"]');
  await page.click('[data-act="coop"]'); await fits("Gemeinsam spielen");
  await page.fill("#iName", "Anna"); await page.click('[data-act="create"]'); await page.waitForSelector("#crew li"); await fits("Lobby");
  assert.deepEqual(page.errors, []);
});

test("Ton: Menümusik nach der ersten Eingabe, stumm schalten, Geräusche fehlerfrei berechnet", { skip }, async t => {
  const page = await open(t, base), music = v => page.waitForFunction(v => sound.playing === v, v);
  await page.click("#sheet h1"); await music(true);
  await page.click("#mSound"); await music(false); assert.equal(await page.evaluate(() => muted), true);
  await page.click("#mSound"); await music(true);
  await page.click('[data-diff="normal"]'); await music(false);        // im Spiel nur Geräusche
  await page.click("#bMenu"); await music(true);
  const bad = await page.evaluate(async () => {
    const bad = [];
    for (const [name, def] of Object.entries(createSound.SOUNDS)) { const d = (await createSound.render(def)).getChannelData(0); let peak = 0; for (const v of d) peak = v === v ? Math.max(peak, Math.abs(v)) : 99; if (peak < 0.5 || peak > 1) bad.push(name); }
    for (const name of [...TYPES.filter(k => TOWERS[k].dmg), ...Object.values(IMPACT)]) if (!createSound.SOUNDS[name]) bad.push(name);
    return bad;
  });
  assert.deepEqual(bad, []); assert.deepEqual(page.errors, []);
});

// Die Abtastrate hängt vom Gerät ab: Der Ton muss mit jeder laufen
for (const rate of [44100, 48000, 96000]) test(`Ton läuft bei ${rate} Hz Ausgabe`, { skip }, async t => {
  const ctx = await browser.newContext(); t.after(() => ctx.close());
  const page = await ctx.newPage(), warnings = []; page.on("console", m => { if (/Ton/.test(m.text())) warnings.push(m.text()); });
  await page.addInitScript(rate => { const Real = AudioContext; window.AudioContext = class extends Real { constructor(o) { super({ sampleRate: rate, ...o }); } }; }, rate);
  await page.goto(base); await page.click("#mSound");
  await page.waitForFunction(() => sound.running && sound.playing, null, { timeout: 5000 });
  await page.waitForFunction(() => $("mSound").textContent === "Ton an (M)", null, { timeout: 5000 }); assert.deepEqual(warnings, []);      // die Beschriftung folgt erst beim nächsten Auffrischen der Leiste
});

});
