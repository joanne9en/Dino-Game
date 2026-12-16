import test from "node:test";
import assert from "node:assert/strict";
import { PoseTracker, SENSITIVITY } from "../frontend/js/pose_tracker.js";

function setup(level = "medium", interval = 50) {
  const actions = [], updates = [];
  const tracker = new PoseTracker({
    config: { boxing: true, quickGuard: true, sensitivity: SENSITIVITY[level] },
    onAction: e => actions.push(e.action), onCalibrationUpdate: e => updates.push(e),
  });
  let now = 0;
  function frame(l = {}, r = {}) {
    now += interval;
    const lm = Array.from({length: 17}, () => ({ x: .5, y: .5, visibility: 1 }));
    lm[0].y = .4;
    const world = lm.map(() => ({ x: 0, y: 0, z: 0 }));
    for (const [i, pose, dir] of [[11, l, 1], [12, r, -1]]) {
      const { angle = 90, depth = .1, y = .46, visibility = 1 } = pose;
      lm[i].x += dir * .1;
      lm[i+2].x += dir * .07;
      lm[i+2].y = .56;
      lm[i+4] = { x: .5 + dir * .06, y, visibility };
      world[i+2].x = .25;
      world[i+4] = { x: .25 - depth / Math.tan(angle * Math.PI / 180), y: 0, z: -depth };
    }
    if (tracker.calibrating) tracker.handleCalibration(lm, world, now);
    else if (tracker.baseline) tracker.detectActions(lm, world, now);
  }
  function hold(n, ...poses) { for (let i = 0; i < n; i++) frame(...poses); }
  function calibrate() {
    tracker.startCalibration();
    hold(42);
    hold(24, {angle: 130, depth: .3});
    hold(24, {}, {angle: 150, depth: .5});
    assert.equal(updates.at(-1).phase, "done");
    assert.deepEqual(actions, []);
    hold(3);
  }
  return {tracker, actions, updates, frame, hold, calibrate};
}

test("individual calibration, angle OR depth, held hand, loss and independent return", () => {
  const {calibrate, hold, actions} = setup();
  calibrate();
  hold(3, {angle: 111}, {angle: 111});
  assert.deepEqual(actions, ["PUNCH_L"]);
  hold(5, {angle: 111}, {depth: .31});
  hold(3, {visibility: 0}, {depth: .31});
  hold(8, {angle: 111}, {depth: .31});
  hold(3, {depth: .16}, {depth: .31});
  hold(3, {depth: .23}, {depth: .31});
  assert.deepEqual(actions, ["PUNCH_L", "PUNCH_R"]);
  hold(3, {}, {depth: .31});
  hold(3, {depth: .21}, {depth: .31});
  assert.deepEqual(actions, ["PUNCH_L", "PUNCH_R", "PUNCH_L"]);
});

test("slow depth-only punch, slight movement on opposite hand, transient spike", () => {
  const {calibrate, frame, actions} = setup();
  calibrate();
  frame({angle: 145});
  frame();
  for (let i=1; i<=60; i++) frame({depth: .1+i*.002}, {depth: .1+i*.0003});
  assert.deepEqual(actions, ["PUNCH_L"]);
});

test("slow simultaneous push stays blocked after timeout, return restores punches", () => {
  const {calibrate, hold, frame, actions} = setup();
  calibrate();
  for (let i=1; i<=60; i++) frame({depth: .1+i*.003}, {depth: .1+i*.006});
  hold(15, {depth: .28}, {depth: .46});
  assert.deepEqual(actions, []);
  hold(8);
  hold(3, {depth: .22});
  assert.deepEqual(actions, ["PUNCH_L"]);
});

test("bad calibration cannot arm, restart discards previous data", () => {
  const {calibrate, hold, tracker, updates} = setup();
  calibrate();
  tracker.startCalibration();
  hold(42);
  hold(30, {angle: 140, depth: .101});
  assert.equal(tracker.baseline, null);
  assert.match(updates.at(-1).message, /左.*重新校準/);
  calibrate();
});

test("full-depth right punch while left stays extended is independent", () => {
  const {calibrate, hold, actions} = setup();
  calibrate();
  hold(2, {depth: .28});
  hold(3, {depth: .28}, {depth: .45});
  assert.deepEqual(actions, ["PUNCH_L", "PUNCH_R"]);
});

test("sync block allows return and guard, never queues a punch", () => {
  const {calibrate, hold, actions, tracker} = setup();
  calibrate();
  hold(2, {angle: 119});
  hold(1, {angle: 119, y: .39}, {y: .39});
  hold(2, {y: .36}, {y: .36});
  assert.equal(tracker.states.GUARD, true);
  assert.equal(tracker.boxingHands.L.state, "READY");
  hold(1);
  assert.equal(tracker.states.GUARD, false);
  hold(10, {angle: 119});
  assert.deepEqual(actions, ["PUNCH_L", "GUARD"]);
  hold(2);
  hold(2, {angle: 119});
  assert.deepEqual(actions, ["PUNCH_L", "GUARD", "PUNCH_L"]);
});

test("high, medium and low thresholds, with noise near the trigger", () => {
  for (const [level, threshold] of [["low", .6], ["medium", .5], ["high", .4]]) {
    const {calibrate, hold, actions} = setup(level);
    calibrate();
    hold(3, {depth: .1 + (threshold - .01) * .2});
    assert.deepEqual(actions, []);
    hold(3, {depth: .1 + threshold * .2});
    for (const delta of [-.02, .02, -.02, .02]) hold(2, {depth: .1 + (threshold + delta) * .2});
    assert.deepEqual(actions, ["PUNCH_L"]);
  }
});

test("calibration pauses for missing landmarks and rejects isolated peaks", () => {
  const {tracker, updates, hold, frame} = setup();
  tracker.startCalibration();
  hold(30);
  frame({visibility: .1});
  hold(20);
  assert.equal(updates.at(-1).stage, 0);
  hold(22);
  hold(10, {angle: 130, depth: .3});
  frame({angle: 131, depth: .36});
  hold(12, {angle: 130, depth: .3});
  hold(24, {}, {angle: 150, depth: .5});
  assert.equal(tracker.baseline.arms.L.maxDepth, .3);
  assert.equal(tracker.baseline.arms.R.maxDepth, .5);
});

test("simultaneous elbow-only extension cannot turn into two punches", () => {
  const {calibrate, hold, actions} = setup();
  calibrate();
  hold(10, {angle: 115}, {angle: 126});
  assert.deepEqual(actions, []);
  hold(8);
  hold(2, {}, {angle: 126});
  assert.deepEqual(actions, ["PUNCH_R"]);
});

test("exactly 25 percent does not rearm and invalid depths cannot rearm", () => {
  const {calibrate, hold, actions} = setup();
  calibrate();
  hold(2, {depth: .2});
  hold(2, {depth: .15});
  hold(2, {angle: NaN});
  hold(2, {depth: .2});
  assert.deepEqual(actions, ["PUNCH_L"]);
  hold(2, {depth: .149});
  hold(2, {depth: .2});
  assert.deepEqual(actions, ["PUNCH_L", "PUNCH_L"]);
});

function onlineSetup(interval) {
  const sim = setup("medium", interval);
  let until = 0;
  sim.tracker.config.onlinePunchUntil = () => until;
  const record = sim.tracker.onAction;
  sim.tracker.onAction = event => {
    record(event);
    if (event.action.startsWith("PUNCH_")) until = sim.tracker.boxingHands.last + 1000;
  };
  sim.calibrate();
  return sim;
}

test("online: held reach never repeats, a partial return above threshold allows another punch", () => {
  const {hold, actions} = onlineSetup();
  hold(50, {angle: 130});
  assert.deepEqual(actions, ["PUNCH_L"]);
  hold(3, {angle: 114});
  hold(2, {angle: 130});
  assert.deepEqual(actions, ["PUNCH_L", "PUNCH_L"]);
});

test("online: ignore the opposite reach through cooldown and accept fresh depth travel", () => {
  const {hold, actions} = onlineSetup();
  hold(2, {depth: .3});
  hold(25, {}, {depth: .5});
  assert.deepEqual(actions, ["PUNCH_L"]);
  hold(3, {}, {depth: .35});
  hold(2, {}, {depth: .5});
  assert.deepEqual(actions, ["PUNCH_L", "PUNCH_R"]);
});

test("online: simultaneous reaches and tracking recovery cannot fire a held hand", () => {
  const {hold, actions} = onlineSetup();
  hold(12, {angle: 130}, {angle: 150});
  hold(8, {visibility: 0});
  hold(25, {angle: 130});
  assert.deepEqual(actions, []);
  hold(3, {angle: 110});
  hold(2, {angle: 130});
  assert.deepEqual(actions, ["PUNCH_L"]);
});

test("online: a single erroneous retraction frame cannot retrigger a held punch", () => {
  const {hold, frame, actions} = onlineSetup();
  hold(30, {angle: 130});
  frame({angle: 100});
  hold(8, {angle: 130});
  assert.deepEqual(actions, ["PUNCH_L"]);
});

test("online: two-frame confirmation still works with 125 ms between camera frames", () => {
  const {hold, actions} = onlineSetup(125);
  hold(4);
  hold(2, {angle: 130});
  assert.deepEqual(actions, ["PUNCH_L"]);
});
