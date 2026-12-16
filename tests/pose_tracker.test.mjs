import test from "node:test";
import assert from "node:assert/strict";
import { PoseTracker } from "../frontend/js/pose_tracker.js";
import { LocalMatch, IMPACT } from "../frontend/boxing/match.js";

const normalArm = { restAngle: 90, maxAngle: 150, restDepth: 0.15, maxDepth: 0.41 };
function fixture(config = {}, leftDir = 1, arm = normalArm) {
  const events = [];
  const tracker = new PoseTracker({ config, onAction: e => events.push(e.action) });
  tracker.baseline = { shoulderWidth: 0.2, shoulderY: 0.5, midX: 0.5, leftDir };
  if (config.boxing) tracker.baseline.arms = { L: arm, R: arm };
  function frame(time, {
    rise = 0, hand = 15, angle = 90, depth = 0.1, raised = false,
    shift = 0, x = 0, y = 0, otherX = 0, otherY = 0, visibility = 1,
    elbowX = 0, elbowY = 0, otherElbowX = elbowX, otherElbowY = elbowY,
    otherDepth = 0,
  } = {}) {
    const center = 0.5 + shift * 0.2;
    const lm = Array.from({ length: 17 }, () => ({ x: center, y: 0.5 - rise * 0.2 }));
    lm[11].x += leftDir * 0.1;
    lm[12].x -= leftDir * 0.1;
    // x is measured in shoulder widths, positive toward that hand's own side.
    const dir = hand === 15 ? leftDir : -leftDir;
    lm[hand - 2].x += dir * elbowX * 0.2;
    lm[hand - 2].y += elbowY * 0.2;
    lm[29 - hand].x -= dir * otherElbowX * 0.2;
    lm[29 - hand].y += otherElbowY * 0.2;
    lm[hand].x += dir * x * 0.2;
    lm[hand].y += y * 0.2;
    lm[hand].visibility = visibility;
    lm[31 - hand].x -= dir * otherX * 0.2;
    lm[31 - hand].y += otherY * 0.2;
    lm[0].y -= 0.1;
    if (raised) lm[15].y = lm[16].y = 0.1;
    const world = lm.map(() => ({ x: 0, y: 0, z: 0 }));
    world[hand - 2].x = 0.25;
    world[hand] = { x: 0.25 - depth / Math.tan(angle * Math.PI / 180), y: 0, z: -depth };
    if (config.boxing) {
      world[29 - hand].x = 0.25;
      world[31 - hand].x = 0.25;
      otherDepth ||= 0.1;
    }
    world[31 - hand].z = -otherDepth;
    tracker.detectActions(lm, world, time);
  }
  return { frame, events, states: tracker.states, count: key => events.filter(e => e === key).length };
}

test("one jump until landing, including a landing during cooldown", () => {
  const { frame, count } = fixture();
  frame(10);
  frame(60, { rise: 0.6 });
  frame(550, { rise: 1 });
  assert.equal(count("JUMP"), 1);
  frame(600);
  frame(650);
  frame(700);
  frame(750, { rise: 0.6 });
  frame(810);
  frame(870);
  frame(1250, { rise: 1.5 });
  assert.equal(count("JUMP"), 3);
});

test("slow upward drift does not trigger high jump", () => {
  const { frame, count } = fixture();
  for (let i = 1; i <= 40; i++) frame(i * 100, { rise: i / 100 });
  assert.equal(count("JUMP"), 0);
});

test("assisted jumps still use the hands", () => {
  const { frame, count } = fixture({ noJumpAssist: true });
  frame(10, { raised: true });
  frame(510, { raised: true });
  frame(560);
  frame(610, { raised: true });
  assert.equal(count("JUMP"), 2);
});

for (const [hand, key] of [[15, "PUNCH_L"], [16, "PUNCH_R"]]) {
  test(key + " needs both elbow bend and wrist return after a jab", () => {
    const { frame, count } = fixture();
    const punch = (t, angle, depth) => frame(t, { hand, angle, depth });
    punch(10, 90, 0.1);
    punch(80, 111, 0.35);
    assert.equal(count(key), 1);
    punch(150, 111, 0.15);
    punch(310, 131, 0.4);
    punch(400, 95, 0.25);
    punch(560, 135, 0.4);
    assert.equal(count(key), 1);
    punch(660, 95, 0.15);
    punch(810, 135, 0.4);
    assert.equal(count(key), 2);
  });

  test(key + " accepts another straight after a sustained return to high guard", () => {
    const { frame, count } = fixture();
    frame(10, { hand, angle: 96, depth: 0.22 });
    frame(90, { hand, angle: 134, depth: 0.37 });
    frame(150, { hand, angle: 142, depth: 0.42 });
    for (const t of [220, 255, 290, 330]) frame(t, { hand, angle: 111, depth: 0.26 });
    assert.equal(count(key), 1);
    frame(410, { hand, angle: 135, depth: 0.38 });
    assert.equal(count(key), 2);
  });

  test(key + " catches a quick foreshortened straight without needing 32 cm of depth", () => {
    const { frame, count } = fixture();
    frame(10, { hand, angle: 91, depth: 0.18 });
    frame(90, { hand, angle: 112, depth: 0.29 });
    assert.equal(count(key), 1);
    frame(400, { hand, angle: 134, depth: 0.36 });
    assert.equal(count(key), 1);
  });

  for (const dir of [1, -1]) {
    test(key + " counts each inward swing once, even with a bent elbow, orientation " + dir, () => {
      const { frame, count } = fixture({}, dir);
      const swing = (time, x) => frame(time, { hand, x, angle: 87, depth: 0.16 });
      swing(10, 0.7);
      swing(70, 0.35);
      swing(140, 0.04);
      assert.equal(count(key), 1);
      swing(180, -0.24);
      swing(430, -0.24);
      swing(500, 0.32);
      swing(560, 0.7);
      assert.equal(count(key), 1);
      swing(660, 0.03);
      assert.equal(count(key), 2);
      assert.equal(count(hand === 15 ? "PUNCH_R" : "PUNCH_L"), 0);
    });
  }
}

test("lean, slow drift, raised hands and tracking loss do not count as swings", () => {
  for (const steps of [
    [[10, { x: 0.7 }], [90, { x: 0.7, shift: -0.65 }]],
    [[10, { x: 0.7 }], [170, { x: 0.4 }], [340, { x: 0.02 }]],
    [[10, { x: 0.7, y: 1.4 }], [100, { x: 0.02 }]],
    [[10, { x: 0.7, visibility: 0.1 }], [100, { x: 0.02 }]],
    [[10, { x: 0.7 }], [100, { x: 0.02, visibility: 0.1 }]],
    [[10, { x: 0.7 }], [100, { x: 0.02, raised: true }]],
    [[10, { x: 0.05 }], [100, { x: 0.7 }]],
  ]) {
    const { frame, count } = fixture();
    for (const [time, pose] of steps) frame(time, pose);
    assert.equal(count("PUNCH_L") + count("PUNCH_R"), 0, JSON.stringify(steps));
  }
});

test("bringing both hands in together still registers guard", () => {
  const { frame, count } = fixture();
  frame(10, { x: 0.8, otherX: 0.8 });
  for (const t of [110, 145, 180]) frame(t, { x: 0.12, otherX: 0.12 });
  assert.equal(count("GUARD"), 1);
  assert.equal(count("PUNCH_L") + count("PUNCH_R"), 0);
});

test("a swing that starts with forward motion scores once, then a straight can follow", () => {
  const { frame, count } = fixture();
  frame(10, { x: 0.73, angle: 90, depth: 0.2 });
  frame(80, { x: 0.46, angle: 110, depth: 0.31 });
  frame(140, { x: -0.10, angle: 107, depth: 0.28 });
  frame(370, { x: -0.10, angle: 110, depth: 0.26 });
  assert.equal(count("PUNCH_L"), 1);
  frame(460, { x: 0.28, angle: 108, depth: 0.25 });
  frame(560, { x: 0.23, angle: 134, depth: 0.41 });
  assert.equal(count("PUNCH_L"), 2);
});

test("a short straight can be followed by a swing after returning to guard", () => {
  const { frame, count } = fixture();
  frame(10, { x: 0.35, angle: 90, depth: 0.16 });
  frame(90, { x: 0.25, angle: 110, depth: 0.29 });
  frame(210, { x: 0.38, angle: 97, depth: 0.23 });
  frame(280, { x: 0.45, angle: 98, depth: 0.23 });
  frame(360, { x: 0.78, angle: 95, depth: 0.23 });
  frame(460, { x: 0.06, angle: 98, depth: 0.23 });
  assert.equal(count("PUNCH_L"), 2);
});

test("a small shoulder bounce during or just after a straight is not a jump", () => {
  // Delays observed on the Pi. Poses are synthetic, not recorded video.
  for (const delay of [0, 25, 61, 62, 159, 178]) {
    const { frame, count, states } = fixture();
    const punch = { angle: 135, depth: 0.38 };
    frame(10);
    if (delay) frame(80, punch);
    if (delay > 40) frame(80 + delay - 33, punch);
    frame(80 + delay, { ...punch, rise: 0.24 });
    assert.equal(count("PUNCH_L"), 1);
    assert.equal(count("JUMP"), 0, "bounce at " + delay + " ms");
    assert.equal(states.JUMP, false);
    frame(400);
    frame(430, { rise: 0.27 });
    assert.equal(count("JUMP"), 1, "normal takeoff after punch");
  }
});

test("a clear jump still registers during a punch", () => {
  const { frame, count } = fixture();
  frame(10);
  frame(70, { angle: 135, depth: 0.36, rise: 0.25 });
  frame(110, { angle: 135, depth: 0.36, rise: 0.53 });
  assert.equal(count("PUNCH_L"), 1);
  assert.equal(count("JUMP"), 1);
});

test("raising hands for jump assist still works after a punch", () => {
  const { frame, count } = fixture({ noJumpAssist: true });
  frame(10);
  frame(80, { angle: 135, depth: 0.38 });
  frame(130, { raised: true });
  assert.equal(count("PUNCH_L"), 1);
  assert.equal(count("JUMP"), 1);
});

for (const [dir, key, hand] of [[1, "LEAN_L", 15], [-1, "LEAN_R", 16]]) {
  test(key + " ignores a brief sideways hook recoil but keeps the punch", () => {
    const { frame, count, states } = fixture();
    frame(10, { hand, x: 0.74 });
    frame(80, { hand, x: 0.05, shift: dir * 0.88 });
    frame(115, { hand, x: 0, shift: dir * 0.45 });
    assert.equal(states[key], false);
    frame(155, { hand });
    frame(195, { hand });
    assert.equal(count(key), 0);
    assert.equal(count(hand === 15 ? "PUNCH_L" : "PUNCH_R"), 1);
  });

  test(key + " rejects a borderline wobble and accepts sustained motion", () => {
    const { frame, count, states } = fixture();
    frame(10);
    frame(50, { shift: dir * 0.65 });
    frame(90);
    assert.equal(count(key), 0);
    for (let t = 130; t <= 370; t += 40) frame(t, { shift: dir * 0.36 });
    assert.equal(count(key), 1);
    assert.equal(states[key], true);
    frame(410);
    frame(450);
    assert.equal(states[key], false);
  });

  test(key + " immediately accepts a clear dodge and preserves it while punching", () => {
    const { frame, count, states } = fixture();
    frame(10);
    frame(60, { shift: dir * 0.95 });
    assert.equal(count(key), 1);
    frame(120, { hand, shift: dir * 0.5, angle: 132, depth: 0.39 });
    assert.equal(count(hand === 15 ? "PUNCH_L" : "PUNCH_R"), 1);
    assert.equal(states[key], true);
    assert.equal(count(key), 1);
  });

  test(key + " can start while a punch is still active", () => {
    const { frame, count, states } = fixture();
    frame(10, { hand });
    frame(80, { hand, angle: 135, depth: 0.38 });
    for (let t = 110; t <= 260; t += 30) frame(t, { hand, shift: dir * 0.67 });
    assert.equal(states[hand === 15 ? "PUNCH_L" : "PUNCH_R"], true);
    assert.equal(count(key), 1);
  });
}

const boxing = { boxing: true, quickGuard: true, impactMs: IMPACT * 1000 };
const chin = { x: 0.28, otherX: 0.28, y: -0.12, otherY: -0.12 };
const forehead = { x: 0.2, otherX: 0.2, y: -0.68, otherY: -0.68 };
// Nose is at -0.50 shoulder widths. Knuckles cover the eyes before wrists do.
const cheekGuard = { x: 0.27, otherX: 0.31, y: -0.43, otherY: -0.49 };
const crown = {
  x: 0.32, otherX: 0.37, y: -0.74, otherY: -0.70,
  elbowX: 1.04, otherElbowX: 1.01, elbowY: -0.41, otherElbowY: -0.37,
};

for (const dir of [1, -1]) {
  test("both hands resting on the head with flared elbows, orientation " + dir, () => {
    const { frame, states, events } = fixture(boxing, dir);
    frame(10, chin);
    frame(60, crown);
    assert.equal(states.GUARD, true);
    frame(105, { ...crown, x: 0.50, otherY: -0.48 });
    assert.equal(states.GUARD, true);
    frame(160, { ...crown, x: 0.73, otherX: 0.76 });
    assert.equal(states.GUARD, false);
    frame(520, crown);
    assert.equal(states.GUARD, true);
    frame(580, chin);
    assert.equal(states.GUARD, false);
    assert.deepEqual(events, ["GUARD", "GUARD"]);
  });
}

test("a crown guard needs both arms raised and hands near the head", () => {
  for (const pose of [
    { ...crown, y: chin.y }, { ...crown, otherElbowY: 0.3 },
    { ...crown, raised: true }, { ...crown, visibility: 0.1 },
    { ...crown, x: 0.7, otherX: 0.7 },
  ]) {
    const { frame, states } = fixture(boxing);
    frame(10, pose);
    frame(50, pose);
    assert.equal(states.GUARD, false);
  }
});

test("a crown guard can follow a straight without canceling its impact", () => {
  const { frame, events, states } = fixture(boxing);
  frame(10, chin);
  frame(45, { ...chin, angle: 145, depth: 0.39 });
  frame(70, { ...chin, angle: 145, depth: 0.39 });
  frame(120, crown);
  assert.equal(states.GUARD, false);
  frame(230, crown);
  assert.equal(states.GUARD, true);
  assert.deepEqual(events, ["PUNCH_L", "GUARD"]);
});

test("raising both fists before impact reduces damage, lowering them restores full damage", () => {
  const { frame, states } = fixture(boxing);
  const match = new LocalMatch(() => {});
  const [me] = match.state.players;
  for (const [time, pose, hp] of [[10, cheekGuard, 97], [510, chin, 87]]) {
    match.act(1, "PUNCH_L");
    frame(time, pose);
    match.send({ type: "action", action: states.GUARD ? "GUARD" : "IDLE" });
    match.tick(IMPACT);
    assert.equal(me.hp, hp);
    match.tick(0.25);
  }
  assert.equal(me.blocks, 1);
});

for (const dir of [1, -1]) {
  test("boxing accepts uneven wrists near the nose, orientation " + dir, () => {
    const { frame, states, events } = fixture(boxing, dir);
    frame(10, chin);
    frame(55, cheekGuard);
    assert.equal(states.GUARD, true);
    frame(90, { ...cheekGuard, otherY: -0.35 });
    assert.equal(states.GUARD, true);
    frame(130, chin);
    assert.equal(states.GUARD, false);
    assert.deepEqual(events, ["GUARD"]);
  });

  test("boxing allows close and wide two-hand guards, orientation " + dir, () => {
    for (const x of [0, 0.49]) {
      const { frame, states, events } = fixture(boxing, dir);
      frame(10, chin);
      frame(60, { ...cheekGuard, x, otherX: x });
      frame(96, { ...cheekGuard, x, otherX: x });
      assert.equal(states.GUARD, true);
      assert.deepEqual(events, ["GUARD"]);
    }
  });
}

test("boxing rejects chin rest, one low hand, crossed or extended arms and lost wrists", () => {
  for (const pose of [
    { ...cheekGuard, y: -0.25, otherY: -0.25 },
    { ...cheekGuard, otherY: chin.otherY },
    { ...cheekGuard, x: -0.15 },
    { ...cheekGuard, angle: 150 },
    { ...cheekGuard, visibility: 0.1 },
  ]) {
    const { frame, states, count } = fixture(boxing);
    frame(10, pose);
    frame(60, pose);
    assert.equal(states.GUARD, false);
    assert.equal(count("GUARD"), 0);
  }
});

test("boxing releases a cheek guard for a straight and restores it after impact", () => {
  const { frame, states, events } = fixture(boxing);
  frame(10, cheekGuard);
  frame(55, { ...cheekGuard, angle: 146, depth: 0.39 });
  frame(80, { ...cheekGuard, angle: 146, depth: 0.39 });
  assert.equal(states.GUARD, false);
  frame(160, cheekGuard);
  assert.equal(states.GUARD, false);
  frame(240, cheekGuard);
  assert.equal(states.GUARD, true);
  assert.deepEqual(events, ["GUARD", "PUNCH_L"]);
});

test("a short jab aimed at nose height still registers beside a raised hand", () => {
  const { frame, events } = fixture(boxing, 1, { ...normalArm, maxDepth: .35 });
  frame(10, { ...cheekGuard, y: -0.26, angle: 88, depth: 0.12 });
  frame(65, { ...cheekGuard, angle: 112, depth: 0.26 });
  frame(90, { ...cheekGuard, angle: 112, depth: 0.26 });
  assert.deepEqual(events, ["PUNCH_L"]);
});

for (const dir of [1, -1]) {
  test("boxing guards only with both hands covering the head, orientation " + dir, () => {
    const { frame, states, events } = fixture(boxing, dir);
    let time = 0;
    for (const pose of [{}, chin, { ...chin, y: forehead.y }, { ...forehead, otherX: -0.15 }]) {
      frame(time + 40, pose);
      frame(time + 80, pose);
      time += 80;
      assert.equal(states.GUARD, false);
    }
    frame(time + 40, chin);
    frame(time + 100, { ...forehead, angle: 110, depth: 0.26 });
    assert.equal(states.GUARD, true);
    frame(time + 140, { ...forehead, y: -0.54 });
    assert.equal(states.GUARD, true);
    frame(time + 200, chin);
    assert.equal(states.GUARD, false);
    assert.deepEqual(events, ["GUARD"]);
  });
}

test("boxing accepts a clear guard on the first frame after the impact window", () => {
  const { frame, states, count } = fixture(boxing);
  frame(10, { x: 0.6, otherX: 0.6 });
  frame(55, { angle: 140, depth: 0.4 });
  frame(80, { angle: 140, depth: 0.4 });
  assert.equal(count("PUNCH_L"), 1);
  frame(145, forehead);
  assert.equal(states.GUARD, false);
  frame(240, forehead);
  assert.equal(states.GUARD, true);
  assert.equal(count("GUARD"), 1);
});

test("boxing still filters a single borderline guard frame", () => {
  const { frame, states } = fixture(boxing);
  const borderline = { ...forehead, angle: 120 };
  frame(10, borderline);
  assert.equal(states.GUARD, false);
  frame(45, borderline);
  assert.equal(states.GUARD, true);
});

for (const [hand, action] of [[15, "PUNCH_L"], [16, "PUNCH_R"]]) {
  test(action + " rearms at 120 ms after a brief return beside the chin", () => {
    const { frame, events } = fixture(boxing, 1,
      { restAngle: 116, maxAngle: 156, restDepth: .24, maxDepth: .36 });
    const rest = { ...chin, hand, angle: 116, depth: 0.24 };
    const jab = { ...chin, hand, angle: 140, depth: 0.30 };
    frame(10, rest);
    frame(45, jab);
    frame(70, jab);
    frame(130, rest);
    frame(165, jab);
    frame(190, jab);
    frame(330, jab);
    frame(650, jab);
    assert.deepEqual(events, [action, action]);
  });

  test(action + " short jabs rearm after one clear return in boxing", () => {
    const { frame, count } = fixture({ boxing: true, quickGuard: true }, 1, { ...normalArm, maxDepth: .33 });
    const rest = { hand, angle: 92, depth: 0.16 };
    const jab = { hand, angle: 109, depth: 0.25 };
    frame(10, rest);
    frame(55, jab);
    frame(80, jab);
    assert.equal(count(action), 1);
    frame(190, rest);
    frame(275, jab);
    frame(300, jab);
    frame(550, jab);
    assert.equal(count(action), 2);
  });
}

for (const dir of [1, -1]) {
  test("a deliberate left straight survives brief wrist occlusion, orientation " + dir, () => {
    const { frame, events } = fixture(boxing, dir, { ...normalArm, maxDepth: .36 });
    for (let i = 0; i <= 8; i++) {
      frame(10 + i * 55, { ...chin, hand: 15, angle: 94 + 3 * i,
        depth: 0.15 + 0.014 * i, visibility: i === 6 ? 0.3 : 1 });
    }
    frame(540, { ...chin, hand: 15, angle: 121, depth: 0.27 });
    assert.deepEqual(events, ["PUNCH_L"]);
  });
}

test("boxing tracks alternating hands independently at 80 ms intervals", () => {
  const { frame, events } = fixture(boxing);
  frame(10, chin);
  for (const [time, hand] of [[90, 15], [170, 16], [250, 15], [330, 16]]) {
    frame(time - 25, { ...chin, hand, angle: 138, depth: 0.35 });
    frame(time, { ...chin, hand, angle: 138, depth: 0.35 });
  }
  assert.deepEqual(events, ["PUNCH_L", "PUNCH_R", "PUNCH_L", "PUNCH_R"]);
});

test("boxing accepts a straight in a low stance, without counting the dip", () => {
  const { frame, states, count } = fixture({ boxing: true });
  for (const time of [10, 50, 90, 130]) frame(time, { rise: -0.55 });
  assert.equal(states.DUCK, true);
  assert.equal(count("PUNCH_L"), 0);
  frame(175, { rise: -0.55, angle: 142, depth: 0.4 });
  frame(200, { rise: -0.55, angle: 142, depth: 0.4 });
  assert.equal(count("PUNCH_L"), 1);
});

test("slow wrist drift and a stationary bent arm are not boxing jabs", () => {
  const { frame, count } = fixture({ boxing: true });
  for (let i = 0; i <= 10; i++) {
    frame(10 + i * 30, { angle: 92 + i * 2, depth: 0.16 + i * 0.009 });
  }
  assert.equal(count("PUNCH_L"), 0);
});

// Sensitivity levels from the boxing setup dialog.
import { SENSITIVITY } from "../frontend/js/pose_tracker.js";

test("medium by default and high catch a lighter straight that low misses", () => {
  for (const [level, expected] of [[undefined, 1], [SENSITIVITY.low, 0], [SENSITIVITY.medium, 1], [SENSITIVITY.high, 1]]) {
    const { frame, count } = fixture({ ...boxing, sensitivity: level });
    frame(10, { ...chin, angle: 95, depth: 0.15 });
    frame(55, { ...chin, angle: 108, depth: 0.29 });
    frame(80, { ...chin, angle: 108, depth: 0.29 });
    assert.equal(count("PUNCH_L"), expected, "sensitivity " + level);
  }
});

test("no sensitivity level turns slow wrist drift or a held guard into a punch", () => {
  for (const level of Object.values(SENSITIVITY)) {
    const drift = fixture({ boxing: true, sensitivity: level });
    for (let i = 0; i <= 10; i++) {
      drift.frame(10 + i * 30, { angle: 92 + i * 2, depth: 0.16 + i * 0.009 });
    }
    assert.equal(drift.count("PUNCH_L"), 0, "drift at " + level);
    const held = fixture({ ...boxing, sensitivity: level });
    for (let t = 10; t < 600; t += 40) held.frame(t, cheekGuard);
    assert.equal(held.count("PUNCH_L") + held.count("PUNCH_R"), 0, "guard at " + level);
  }
});

test("fists dropped to mouth height release the guard", () => {
  const { frame, states } = fixture(boxing);
  frame(10, cheekGuard);
  frame(50, cheekGuard);
  assert.equal(states.GUARD, true);
  // Wrists 0.18 shoulder widths below the nose used to keep the guard up.
  frame(90, { ...cheekGuard, y: -0.32, otherY: -0.32 });
  assert.equal(states.GUARD, false);
});

test("high sensitivity raises a slightly wide guard that medium rejects", () => {
  const wide = { ...cheekGuard, x: 0.55, otherX: 0.55 };
  for (const [level, expected] of [[1, false], [SENSITIVITY.high, true]]) {
    const { frame, states } = fixture({ ...boxing, sensitivity: level });
    frame(10, wide);
    frame(50, wide);
    assert.equal(states.GUARD, expected, "sensitivity " + level);
  }
});

test("the boxing guard holdoff keeps a returning high guard from canceling the punch", () => {
  // camera.js extends the impact window by 120 ms for this reason.
  const { frame, states } = fixture({ ...boxing, impactMs: IMPACT * 1000 + 120 });
  const match = new LocalMatch(() => {});
  const [, cpu] = match.state.players;
  frame(10, cheekGuard);
  frame(55, { ...cheekGuard, angle: 146, depth: 0.39 });
  frame(80, { ...cheekGuard, angle: 146, depth: 0.39 });
  // The referee (local game loop or the Pi) receives the punch about 90 ms
  // later, so its impact is due around t = 330 ms on the tracker's clock.
  match.send({ type: "action", action: "PUNCH_L" });
  // The hands are back at the face just after the old 160 ms block.
  frame(250, cheekGuard);
  frame(290, cheekGuard);
  match.tick(0.1);
  match.send({ type: "action", action: states.GUARD ? "GUARD" : "IDLE" });
  match.tick(0.1);
  assert.equal(cpu.hp, 90, "the punch must still land");
});

// Raising both fists into a guard, one ahead of the other.
const low = { x: 0.3, otherX: 0.3, y: 0.7, otherY: 0.7, angle: 92, depth: 0.12 };
const lift = [
  [10, low],
  [60, { ...low, y: 0.25, otherY: 0.55, angle: 104, depth: 0.2 }],
  [110, { ...low, y: -0.2, otherY: 0.3, angle: 122, depth: 0.3 }],
  [160, { ...low, y: -0.45, otherY: 0.05, angle: 128, depth: 0.33 }],
  [210, { ...low, y: -0.5, otherY: -0.1, angle: 126, depth: 0.32 }],
];

test("lifting both hands with the left one higher is not a punch", () => {
  for (const level of [1, ...Object.values(SENSITIVITY)]) {
    const { frame, count } = fixture({ ...boxing, sensitivity: level });
    for (const [time, pose] of lift) frame(time, pose);
    // Holding the uneven high hands afterwards is not a punch either.
    for (let t = 260; t <= 700; t += 40) frame(t, lift[4][1]);
    assert.equal(count("PUNCH_L") + count("PUNCH_R"), 0, "sensitivity " + level);
  }
});

test("the same left-hand motion is still a punch while the right hand holds still", () => {
  const { frame, count } = fixture(boxing);
  for (const [time, pose] of lift) frame(time, { ...pose, otherY: 0.7 });
  assert.equal(count("PUNCH_L"), 1);
});

test("a jab right after lifting into guard is accepted once both hands settle", () => {
  const { frame, count } = fixture(boxing);
  for (const [time, pose] of lift) frame(time, pose);
  const set = { ...chin, angle: 95, depth: 0.15 };
  for (let t = 260; t <= 500; t += 40) frame(t, set);
  frame(535, { ...chin, angle: 140, depth: 0.36 });
  frame(560, { ...chin, angle: 140, depth: 0.36 });
  assert.equal(count("PUNCH_L"), 1);
});

test("pushing both hands forward together is not a punch", () => {
  const { frame, count } = fixture(boxing);
  frame(10, { ...chin, angle: 95, depth: 0.12, otherDepth: 0.12 });
  frame(60, { ...chin, angle: 120, depth: 0.26, otherDepth: 0.24 });
  frame(110, { ...chin, angle: 138, depth: 0.36, otherDepth: 0.33 });
  assert.equal(count("PUNCH_L") + count("PUNCH_R"), 0);
});

test("dino crouch enters and releases independently of boxing calibration", () => {
  const { frame, states, count } = fixture();
  frame(10);
  for (const time of [50, 90, 130]) frame(time, { rise: -0.55 });
  assert.equal(states.DUCK, true);
  for (const time of [170, 210, 250]) frame(time);
  assert.equal(states.DUCK, false);
  assert.equal(count("DUCK"), 1);
});
