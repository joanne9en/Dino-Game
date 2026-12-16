import test from "node:test";
import assert from "node:assert/strict";
import { LocalMatch } from "../frontend/boxing/match.js";

for (const [interval, action] of [
  [0.3, "PUNCH_L"], [0.35, "PUNCH_R"],
]) {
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

test("early alternating inputs cannot interrupt a punch or start a flurry", () => {
  const match = new LocalMatch(() => {});
  match.act(0, "PUNCH_L");
  for (const dt of [0.07, 0.1, 0.1]) {
    match.tick(dt);
    match.act(0, "PUNCH_R");
    assert.equal(match.state.players[0].punch.action, "PUNCH_L");
  }
  match.tick(0.2);
  assert.equal(match.state.players[0].punch, null);
  assert.equal(match.state.players[0].thrown, 1);
  assert.equal(match.state.players[1].hp, 90);
});

test("guard cancels a buffered follow-up after impact", () => {
  const match = new LocalMatch(() => {});
  match.act(0, "PUNCH_L");
  match.tick(0.32);
  match.act(0, "PUNCH_R");
  match.act(0, "GUARD");
  match.tick(0.4);
  assert.equal(match.state.players[0].thrown, 1);
  assert.equal(match.state.players[1].hp, 90);
});

test("guard cancels the swing before impact", () => {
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

test("each block absorbs the hit and costs 30 in addition to ongoing drain", () => {
  const events = [];
  const match = new LocalMatch(e => events.push(e));
  const [me, rival] = match.state.players;
  match.act(0, "GUARD");
  match.tick(.5);
  assert.equal(me.stamina, 96);
  for (const remaining of [66, 36, 6, 0]) {
    match.hit(1);
    assert.equal(me.hp, 100);
    assert.equal(me.stamina, remaining);
    assert.equal(events.at(-1).blocked, true);
  }
  assert.equal(me.blocks, 4);
  assert.equal(rival.landed, 0);
  assert.equal(me.guard, false);
  assert.equal(me.exhausted, true);
  match.hit(1);
  assert.equal(me.hp, 90);
  assert.equal(events.at(-1).blocked, false);
  match.tick(.4);
  match.act(0, "GUARD");
  assert.equal(me.guard, false);
  match.act(0, "IDLE");
  match.act(0, "GUARD");
  assert.equal(me.guard, true);
});

test("CPU releases its guard after exhaustion and can fight again", () => {
  const match = new LocalMatch(() => {});
  const cpu = match.state.players[1];
  cpu.stamina = 20;
  match.act(1, "GUARD");
  match.hit(0);
  match.tick(.8);
  match.act(1, "PUNCH_R");
  assert.equal(cpu.thrown, 1);
});
