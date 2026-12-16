import test from "node:test";
import assert from "node:assert/strict";
import { PoseTracker } from "../frontend/js/pose_tracker.js";

function fixture(config = {}) {
  const events = [];
  const tracker = new PoseTracker({
    config: { boxing: true, ...config },
    onAction: e => events.push(e.action),
  });
  // Only four image landmarks. The shoulders are deliberately uneven.
  function frame(now, left = .6, right = .6, visibility = 1) {
    const lm = [];
    lm[11] = { x: .65, y: .45 };
    lm[12] = { x: .35, y: .55 };
    lm[15] = { x: .8, y: left, visibility };
    lm[16] = { x: .2, y: right };
    if (tracker.calibrating) tracker.handleCalibration(lm, null, now);
    else tracker.detectActions(lm, null, now);
  }
  return { tracker, frame, events, states: tracker.states };
}

test("calibration requires a continuous second with both wrists down", () => {
  const { tracker, frame, events } = fixture();
  tracker.startCalibration();
  frame(0);
  frame(900, .3);
  frame(1000);
  frame(1900, .6, .6, 0);
  frame(2000);
  frame(2999);
  assert.equal(tracker.calibrating, true);
  frame(3000);
  assert.equal(tracker.calibrating, false);
  frame(3001, .6, .5);
  assert.deepEqual(events, ["PUNCH_R"]);
});

test("each hand follows its own shoulder without elbow or depth data", () => {
  const { frame, states, events } = fixture();
  frame(0);
  frame(10, .45, .55);
  assert.deepEqual(events, []);
  frame(20, .449, .6);
  assert.equal(states.PUNCH_L, true);
  frame(800, .3);
  frame(900, .45);
  frame(950, .4);
  assert.deepEqual(events, ["PUNCH_L"]);
  frame(960, .451);
  assert.equal(states.PUNCH_L, false);
  frame(970, .44);
  frame(1670, .5, .5);
  assert.deepEqual(events, ["PUNCH_L", "PUNCH_L", "PUNCH_R"]);
});

test("guard is immediate even mid-punch and lowering one wrist does not punch", () => {
  const { frame, states, events } = fixture();
  frame(0, .4, .5);
  frame(10, .4, .5);
  frame(800, .4, .6);
  assert.equal(states.GUARD, false);
  frame(810);
  frame(820, .4);
  frame(830, .4, .5);
  assert.equal(states.GUARD, true);
  assert.equal(states.PUNCH_L, false);
  frame(1600, .6, .5);
  assert.deepEqual(events, ["GUARD", "PUNCH_L", "GUARD"]);
});

test("both hands share 700 ms and an early raise is never replayed", () => {
  const { frame, events } = fixture();
  frame(0, .4);
  frame(699, .6, .3);
  frame(700, .6, .3);
  frame(710);
  frame(720, .6, .3);
  frame(1420, .4);
  assert.deepEqual(events, ["PUNCH_L", "PUNCH_R", "PUNCH_L"]);
});

test("tracking loss releases guard and cannot rearm a held punch", () => {
  const { frame, tracker, states, events } = fixture();
  frame(0, .4);
  frame(500, .6, .6, .1);
  frame(800, .4);
  frame(900, .4, .4);
  tracker.detectActions(null, null, 950);
  assert.equal(states.GUARD, false);
  frame(1000, .4);
  assert.deepEqual(events, ["PUNCH_L", "GUARD"]);
});

test("online cooldown follows the actual send time", () => {
  const { frame, events } = fixture({ onlinePunchUntil: () => 750 });
  frame(740, .4);
  frame(745);
  frame(750, .6, .4);
  assert.deepEqual(events, ["PUNCH_R"]);
});
