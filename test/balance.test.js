"use strict";
const test = require("node:test"), assert = require("node:assert"), { play } = require("../tools/balance.js");

test("Bots spielen eine Partie zu Ende, bei gleicher Vorgabe immer gleich", () => {
  for (const job of [{ players: 1, diff: "schwer", bot: "passend", seed: 1 }, { players: 2, diff: "schwer", bot: "zufall", seed: 1 }]) {
    const a = play(job); assert.ok(a.done && a.towers > 5 && a.wave >= 1); assert.deepEqual(play(job), a);
  }
});
