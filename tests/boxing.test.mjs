import test from "node:test";
import assert from "node:assert/strict";
import { LocalMatch } from "../frontend/boxing/match.js";

for (const [interval, action] of [[0.22, "PUNCH_L"], [0.07, "PUNCH_R"]]) {
  test("a follow-up at " + interval + "s lands once after the first punch", () => {
    const match = new LocalMatch(() => {});
    const [me, rival] = match.state.players;
    match.act(0, "PUNCH_L");
    match.tick(interval);
    match.act(0, action);
    assert.equal(me.thrown, 1);
    assert.equal(me.stamina, 90);
    for (let i = 0; i < 40; i++) match.tick(0.01);
    assert.equal(me.thrown, 2);
    assert.equal(rival.hp, 80);
  });
}

test("guard cancels both the swing and buffered follow-up", () => {
  const match = new LocalMatch(() => {});
  match.act(0, "PUNCH_L");
  match.tick(0.07);
  match.act(0, "PUNCH_R");
  match.act(0, "GUARD");
  match.tick(0.4);
  assert.equal(match.state.players[0].guard, true);
  assert.equal(match.state.players[0].thrown, 1);
  assert.equal(match.state.players[1].hp, 100);
});
