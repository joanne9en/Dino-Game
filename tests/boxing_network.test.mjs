import test from "node:test";
import assert from "node:assert/strict";
import { RemoteMatch } from "../frontend/boxing/network.js";

test("online inputs cancel opposite punches in one frame and share a 1000 ms cooldown", t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const frames = [], sent = [];
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  const socket = Object.assign(new EventTarget(), {
    readyState: 1,
    send: data => sent.push(JSON.parse(data).action),
  });
  const match = new RemoteMatch(socket, {players: [{stamina: 100}, {}]}, () => {});
  const punch = side => match.send({type: "action", action: "PUNCH_" + side});
  punch("L");
  punch("R");
  frames.shift()();
  assert.deepEqual(sent, []);
  punch("R");
  frames.shift()();
  now = 999;
  assert.equal(punch("L"), false);
  assert.equal(punch("R"), false);
  assert.equal(frames.length, 0);
  now = 1000;
  punch("L");
  frames.shift()();
  now = 2000;
  punch("L");
  frames.shift()();
  assert.deepEqual(sent, ["PUNCH_R", "PUNCH_L", "PUNCH_L"]);
  match.dispose();
});
