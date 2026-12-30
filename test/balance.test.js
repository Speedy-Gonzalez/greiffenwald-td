"use strict";
const test = require("node:test"), assert = require("node:assert"), { play, pickLevels, BOTS } = require("../tools/balance.js"), { LEVELS } = require("../sim.js");

test("Bots spielen eine Partie zu Ende, bei gleicher Vorgabe immer gleich", () => {
  for (const job of [{ players: 1, diff: "schwer", bot: "passend", seed: 1 }, { players: 2, diff: "schwer", bot: "zufall", seed: 1 }]) {
    const a = play(job); assert.ok(a.done && a.towers > 5 && a.wave >= 1); assert.deepEqual(play(job), a);
  }
});

test("Bot spielt ein Level zu Ende und baut nur, was es dort gibt", () => {
  for (const level of Object.keys(LEVELS)) for (const bot of ["passend", "zufall"]) {
    const job = { level, players: 1, diff: "normal", bot, seed: 1 }, a = play(job), { towers, waves } = LEVELS[level]; assert.deepEqual(play(job), a);
    assert.ok(a.done && a.level === level && a.towers > 2); assert.ok(Object.keys(a.spent).every(t => towers.includes(t)), `${level}: ${Object.keys(a.spent)}`); assert.ok(a.won ? a.wave === waves.length : a.wave < waves.length);
  }
  assert.ok(BOTS["ohne-klinge"]); assert.equal(play({ level: "raeuberfurt", players: 1, diff: "normal", bot: "ohne-klinge", seed: 1 }).spent.klinge, undefined);
});

test("Auswahl der Level: Nummern, Bereiche, Schlüssel", () => {
  const all = Object.keys(LEVELS);
  assert.deepEqual(pickLevels("alle"), all); assert.deepEqual(pickLevels("1-99"), all); assert.deepEqual(pickLevels("2,1"), all.slice(0, 2)); assert.deepEqual(pickLevels(`${all[1]},2`), [all[1]]);
  for (const bad of ["", "0", "99", "50-60", "fehlt", "1,fehlt", "constructor", "2-1"]) assert.equal(pickLevels(bad), null, bad);
});
