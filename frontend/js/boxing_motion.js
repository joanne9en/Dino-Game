// Distances are in MediaPipe world metres, except image offsets in shoulder widths.
export const BOXING = {
  stages: [
    { ms: 2000, prompt: "雙拳放在下巴兩旁，保持不動" },
    { ms: 1000, side: "L", prompt: "左拳向鏡頭自然伸出，右拳留在下巴旁" },
    { ms: 1000, side: "R", prompt: "左拳收回下巴旁，右拳向鏡頭自然伸出" },
  ],
  stageTimeoutMs: 15000, maxGapMs: 250, minSamples: 5,
  visibility: 0.45, minAngle: 15, minDepth: 0.05,
  angleJitter: 16, depthJitter: 0.07,
  threshold: { low: 0.6, medium: 0.5, high: 0.4 },
  onlineTravel: 0.2, returnRatio: 0.25, confirmFrames: 2,
  syncBlockMs: 250, syncWindowMs: 300, leadRise: 0.25, trailRise: 0.12,
  pushTravel: 0.045, pushRatio: 0.3, slowTravel: 0.005,
};

const sides = ["L", "R"];
const median = values => {
  const v = values.sort((a, b) => a - b);
  return (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2;
};

export function reliable(lm, world, i) {
  return [i, i + 2, i + 4].every(j => {
    const p = lm[j], w = world[j];
    return p && w && (p.visibility ?? 1) > BOXING.visibility &&
      (w.visibility ?? 1) > BOXING.visibility &&
      [p.x, p.y, w.x, w.y, w.z].every(Number.isFinite);
  }) && [i, i+4].every(j => {
    const a = world[j], b = world[i+2];
    return Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z) > 0.01;
  });
}

export class BoxingCalibration {
  index = 0;
  samples = [];
  baseline = null;

  status(warning = "") {
    const stage = BOXING.stages[this.index];
    const elapsed = this.samples.length ? this.samples.at(-1).ts - this.samples[0].ts : 0;
    const remainingSec = Math.ceil((stage.ms - elapsed) / 1000);
    return { phase: "counting", stage: this.index, remainingSec,
      message: (this.index + 1) + "/3　" + stage.prompt + "（" + remainingSec + " 秒）" + warning };
  }

  update(lm, world, now, angleDeg3D) {
    const { side, ms } = BOXING.stages[this.index];
    const reset = warning => {
      this.samples = [];
      return this.status(warning);
    };
    if (!lm || !world || !reliable(lm, world, 11) || !reliable(lm, world, 12) ||
        !Number.isFinite(lm[0]?.y) || !Number.isFinite(lm[0]?.x) ||
        (lm[0].visibility ?? 1) <= BOXING.visibility)
      return reset("　請讓頭、雙肩、手肘和手腕入鏡");
    const [ls, rs] = [lm[11], lm[12]];
    const sw = Math.hypot(ls.x - rs.x, ls.y - rs.y);
    if (sw <= 0.04) return reset("　請靠近鏡頭");
    const sample = { ts: now, shoulderWidth: sw, shoulderY: (ls.y + rs.y)/2,
      midX: (ls.x + rs.x)/2, leftDir: Math.sign(ls.x - rs.x) || 1, noseY: lm[0].y };
    for (const [key, i] of [["L", 11], ["R", 12]]) {
      const wrist = lm[i+4];
      const offset = (wrist.x - lm[0].x) * sample.leftDir * (key === "L" ? 1 : -1) / sw;
      if (key !== side && (offset < -0.05 || offset > 0.8 ||
          wrist.y < lm[0].y + 0.1 * sw || wrist.y > sample.shoulderY + 0.3 * sw))
        return reset("　請將待機手放回下巴旁");
      sample[key + "Angle"] = angleDeg3D(world[i], world[i+2], world[i+4]);
      sample[key + "Depth"] = world[i].z - world[i+4].z;
    }
    const first = this.samples[0];
    if (first && (now - this.samples.at(-1).ts > BOXING.maxGapMs ||
        (side ? [side] : sides).some(key =>
          Math.abs(sample[key+"Angle"] - first[key+"Angle"]) > BOXING.angleJitter ||
          Math.abs(sample[key+"Depth"] - first[key+"Depth"]) > BOXING.depthJitter)))
      this.samples = [];
    if (side) {
      const rest = this.baseline.arms[side];
      if (sample[side+"Angle"] - rest.restAngle < BOXING.minAngle ||
          sample[side+"Depth"] - rest.restDepth < BOXING.minDepth)
        return reset("　" + (side === "L" ? "左" : "右") + "拳伸展幅度不足，請伸出或重新校準");
    }
    this.samples.push(sample);
    if (now - this.samples[0].ts < ms || this.samples.length < BOXING.minSamples)
      return this.status();

    // A median over the held pose rejects isolated peaks in the estimated Z axis.
    const value = key => median(this.samples.map(s => s[key]));
    if (!side) {
      this.baseline = { arms: {} };
      for (const key of ["shoulderWidth", "shoulderY", "midX", "leftDir", "noseY"])
        this.baseline[key] = value(key);
      for (const key of sides)
        this.baseline.arms[key] = { restAngle: value(key+"Angle"), restDepth: value(key+"Depth") };
    } else {
      Object.assign(this.baseline.arms[side], { maxAngle: value(side+"Angle"), maxDepth: value(side+"Depth") });
    }
    this.samples = [];
    if (++this.index === BOXING.stages.length) return { phase: "done", baseline: this.baseline };
    return this.status();
  }
}

export class BoxingHands {
  constructor() {
    this.blockUntil = 0;
    this.history = [];
    for (const side of sides) this[side] = { state: "READY", frames: 0 };
  }

  lost() {
    this.history = [];
    for (const side of sides) this[side].frames = 0;
  }

  update(arms, calibration, now, threshold, guarding, emit, onlineUntil) {
    const online = onlineUntil !== undefined;
    if (online !== this.online) {
      this.lost();
      this.blockUntil = 0;
      this.online = online;
    }
    if (now - this.last > BOXING.maxGapMs) this.lost();
    this.last = now;
    for (const side of sides) {
      const a = arms[side], c = calibration?.[side];
      if (!a.visible || !c) continue;
      const da = c.maxAngle - c.restAngle, dz = c.maxDepth - c.restDepth;
      if (!(da >= BOXING.minAngle && dz >= BOXING.minDepth)) continue;
      a.angleRatio = (a.angle - c.restAngle) / da;
      a.depthRatio = (a.depth - c.restDepth) / dz;
      a.ratio = Math.max(a.angleRatio, a.depthRatio);
    }

    const { L, R } = arms;
    // Keep only the last baseline pair, never a pending reach, while blocked.
    if (online && (now < onlineUntil || guarding || now < this.blockUntil)) {
      for (const side of sides) this[side].frames = 0;
      this.history = [...this.history.slice(-1), {ts: now, L, R}];
      return;
    }
    const recent = this.history.filter(s => now - s.ts <= BOXING.syncWindowMs);
    // At low frame rates keep enough samples for two baseline frames
    // and the first confirmation. The two-hand sync window stays fixed.
    this.history = online && recent.length < 3 ? this.history.slice(-3) : recent;
    const reaching = side => {
      const a = arms[side];
      if (!(a.ratio + 1e-9 >= threshold)) return false;
      if (!online) return this[side].state === "READY";
      // Require two baseline samples so a single bad frame cannot make
      // a stationary arm look like a new punch when tracking stabilizes.
      return ["angleRatio", "depthRatio"].some(key => {
        if (!(a[key] + 1e-9 >= threshold)) return false;
        const baseline = a[key] - BOXING.onlineTravel + 1e-9;
        return this.history.some((sample, i) => i > 0 &&
          sample[side][key] <= baseline && this.history[i - 1][side][key] <= baseline);
      });
    };
    const candidates = sides.filter(reaching);
    if (Number.isFinite(L.ratio) && Number.isFinite(R.ratio)) {
      const sync = recent.some(s => {
        const l = s.L.y - L.y, r = s.R.y - R.y;
        const raised = Math.max(l, r) >= BOXING.leadRise && Math.min(l, r) >= BOXING.trailRise;
        const pushed = Math.min(L.depth - s.L.depth, R.depth - s.R.depth) >= BOXING.pushTravel;
        return raised || pushed;
      });
      // Slow simultaneous reaches may travel very little within the short window.
      const slowPush = sides.every(key => (online || this[key].state === "READY") &&
        arms[key].depthRatio >= BOXING.pushRatio &&
        recent.some(s => arms[key].depth > s[key].depth + BOXING.slowTravel));
      // Foreshortening can flatten both depth traces. Check simultaneous
      // threshold crossings as well, without blocking an already held hand.
      if (sync || slowPush || candidates.length === 2) {
        this.blockUntil = now + BOXING.syncBlockMs;
        this.lost();
      }
    } else if (!online) this.history = [];

    if (online) {
      for (const side of sides) {
        const hand = this[side];
        if (now < this.blockUntil || !candidates.includes(side)) hand.frames = 0;
        else if (++hand.frames >= BOXING.confirmFrames) {
          this.lost();
          emit(side, arms[side]);
          break;
        }
      }
      // A missing hand needs a new baseline when it becomes visible again.
      for (const side of sides) {
        if (!Number.isFinite(arms[side].ratio)) {
          for (const sample of this.history) sample[side] = {};
        }
      }
      this.history.push({ts: now, L, R});
      return;
    }
    if (Number.isFinite(L.ratio) && Number.isFinite(R.ratio)) this.history.push({ts: now, L, R});

    for (const side of sides) {
      const hand = this[side], a = arms[side];
      if (!Number.isFinite(a.ratio)) {
        hand.frames = 0;
        continue;
      }
      if (a.ratio + 1e-9 < BOXING.returnRatio) hand.state = "READY";
      if (hand.state !== "READY" || a.ratio + 1e-9 < threshold) {
        hand.frames = 0;
        continue;
      }
      const blocked = guarding || now < this.blockUntil;
      if (!blocked && ++hand.frames < BOXING.confirmFrames) continue;
      // Consume blocked reaches too. A held hand may never fire on unblock.
      hand.state = "PUNCHED";
      hand.frames = 0;
      if (!blocked) {
        // A second hand starting now is an independent punch, even if the
        // first hand remains fully extended within the movement window.
        this.history = this.history.slice(-1);
        emit(side, a);
      }
    }
  }
}
