export const PUNCH_COOLDOWN_MS = 700;
export const READY_PROMPT = "請讓雙肩與雙手腕入鏡，雙手腕放在各自肩膀下方";

function wristHeights(lm) {
  if (![11, 12, 15, 16].every(i =>
    Number.isFinite(lm?.[i]?.y) && (lm[i].visibility ?? 1) > 0.45)) return null;
  // Image Y increases downward. Follow each shoulder as the player moves.
  return { L: lm[11].y - lm[15].y, R: lm[12].y - lm[16].y };
}

export class BoxingCalibration {
  start = null;

  status() {
    return { phase: "counting", message: READY_PROMPT + "，保持 1 秒。" };
  }

  update(lm, now) {
    const heights = wristHeights(lm);
    if (!heights || heights.L >= 0 || heights.R >= 0) {
      this.start = null;
      return this.status();
    }
    this.start ??= now;
    if (now - this.start < 1000) return this.status();
    return { phase: "done", baseline: {
      midX: (lm[11].x + lm[12].x) / 2,
      shoulderY: (lm[11].y + lm[12].y) / 2,
    } };
  }
}

export class BoxingHands {
  ready = { L: true, R: true };
  nextPunchAt = 0;
  active = null;

  update(lm, now, onlinePunchUntil = 0) {
    const heights = wristHeights(lm);
    if (!heights) {
      this.active = null;
      return null;
    }
    for (const side of ["L", "R"]) {
      if (heights[side] < 0) this.ready[side] = true;
    }
    // Consume both raises so lowering one hand after a guard cannot punch.
    if (heights.L > 0 && heights.R > 0) {
      this.ready.L = this.ready.R = false;
      this.active = null;
      return "GUARD";
    }
    const side = heights.L > 0 ? "L" : heights.R > 0 ? "R" : null;
    const key = side ? "PUNCH_" + side : null;
    if (key !== this.active) this.active = null;
    if (!side || !this.ready[side]) return this.active;
    this.ready[side] = false;
    // A raise during cooldown is discarded, never queued.
    if (now < Math.max(this.nextPunchAt, onlinePunchUntil)) return null;
    this.nextPunchAt = now + PUNCH_COOLDOWN_MS;
    this.active = key;
    return key;
  }
}
