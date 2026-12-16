/**
 * Pi-Motion Arcade — Shared MediaPipe Pose Tracker & 7-Action Detector
 *
 * Detects 7 actions from webcam feed using @mediapipe/tasks-vision (PoseLandmarker Full):
 *   JUMP, DUCK, PUNCH_L, PUNCH_R, GUARD, LEAN_L, LEAN_R
 */

const WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

// Upper-body + torso skeleton connections for clean low-overhead overlay
const POSE_CONNECTIONS = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [24, 26],
  [25, 27],
  [26, 28],
];

export const DEFAULT_CONFIG = {
  jumpVel: 1.25, // shoulder-widths per second upward
  jumpDisp: 0.10, // minimum upward displacement in shoulder-widths
  duckDisp: 0.34, // downward displacement in shoulder-widths
  punchDepth: 0.20, // minimum forward wrist depth (meters)
  punchAngle: 130, // elbow extension angle threshold (degrees)
  punchVel: 0.55, // meters/sec forward thrust (fallback direct-into-lens)
  leanThresh: 0.30, // lateral shoulder shift in shoulder-widths
  noJumpAssist: false, // raise both hands above head to trigger JUMP
  mirrorVideo: true,
  // Boxing only. 1 keeps the tuned thresholds; larger accepts weaker punches
  // and a looser guard. The setup dialog maps 低/中/高 to these values.
  sensitivity: 1,
};

export const SENSITIVITY = { low: 0.85, medium: 1.15, high: 1.35 };

function angleDeg3D(a, b, c) {
  // Angle at point b formed by vectors ba and bc
  const bax = a.x - b.x;
  const bay = a.y - b.y;
  const baz = a.z - b.z;
  const bcx = c.x - b.x;
  const bcy = c.y - b.y;
  const bcz = c.z - b.z;
  const dot = bax * bcx + bay * bcy + baz * bcz;
  const magA = Math.hypot(bax, bay, baz) || 1e-6;
  const magC = Math.hypot(bcx, bcy, bcz) || 1e-6;
  const cos = Math.max(-1, Math.min(1, dot / (magA * magC)));
  return (Math.acos(cos) * 180) / Math.PI;
}

// Each hand must return before it can score again. A swing can stay bent
// throughout, so use the sideways return instead of just the elbow angle.
function handReturned(recovery, arm, now, nearChin) {
  const ease = recovery.ease ?? 1;
  if (!arm.visible) {
    recovery.guardSince = null;
    return false;
  }
  recovery.peakDepth = Math.max(recovery.peakDepth, arm.depth);
  recovery.innerX = Math.min(recovery.innerX, arm.x);
  if (arm.y > 0.7 && arm.depth < 0.25) return true;
  if (recovery.swing && arm.x >= 0.15 && arm.x - recovery.innerX >= 0.22) return true;
  if (recovery.swing && !recovery.boxing) return false;
  // A short jab can return to a high guard between two camera samples.
  if (nearChin && arm.angle < 120 && arm.depth <= 0.30 &&
      (recovery.peakDepth - arm.depth >= 0.05 / ease || recovery.peakAngle - arm.angle >= 22 / ease)) return true;
  if (recovery.boxing && arm.angle < 115 && arm.depth <= 0.29 &&
      recovery.peakDepth - arm.depth >= 0.075 / ease) return true;
  if (recovery.swing && arm.angle < 102 && arm.depth < 0.20) {
    // A held hook is also bent. Require actual movement back toward the guard.
    return arm.x - recovery.innerX >= 0.15;
  }
  if (arm.angle < 102 && arm.depth < 0.20) return true;

  // A sustained return to guard also counts, even if the wrist stays forward.
  // Ignore isolated depth/angle changes while the same punch is in flight.
  const atGuard = arm.angle < 118 && arm.depth <= 0.29 &&
    recovery.peakDepth - arm.depth >= 0.05;
  if (!atGuard) recovery.guardSince = null;
  else if (recovery.guardSince === null) recovery.guardSince = now;
  return recovery.guardSince !== null && now - recovery.guardSince >= 55;
}

export class PoseTracker {
  constructor(options = {}) {
    this.config = { ...DEFAULT_CONFIG, ...(options.config || {}) };
    this.onFrame = options.onFrame || (() => {});
    this.onAction = options.onAction || (() => {});
    this.onCalibrationUpdate = options.onCalibrationUpdate || (() => {});
    this.onStatus = options.onStatus || (() => {});

    this.landmarker = null;
    this.delegate = "GPU";
    this.video = null;
    this.canvas = null;
    this.ctx = null;

    this.running = false;
    this.rafId = null;
    this.lastVideoTime = -1;
    this.lastFrameTs = 0;

    // FPS / inference tracking
    this.fpsSamples = [];
    this.lastInferMs = 0;

    // Calibration state
    this.baseline = null;
    this.calibrating = false;
    this.calibStartMs = 0;
    this.calibDurationMs = 3000;
    this.calibSamples = [];

    // Filtered signals & previous frame memory
    this.prevTs = 0;
    this.filt = {
      shoulderY: null,
      midX: null,
    };
    this.prevShoulderY = null;
    this.pendingLean = null;
    // Rolling 350ms arm history for crisp, un-smeared punch velocity & thrust delta
    this.armHistory = {
      L: [],
      R: [],
    };
    this.punchRecovery = { L: null, R: null };
    this.guardBlockUntil = 0;
    this.guardHoldFrames = 0;
    this.guardEmitCooldownUntil = 0;

    // Action states, latches, cooldowns, re-arm flags
    this.states = {
      JUMP: false,
      DUCK: false,
      PUNCH_L: false,
      PUNCH_R: false,
      GUARD: false,
      LEAN_L: false,
      LEAN_R: false,
    };
    this.latchUntil = {
      JUMP: 0,
      PUNCH_L: 0,
      PUNCH_R: 0,
    };
    this.cooldownUntil = {
      JUMP: 0,
      PUNCH_L: 0,
      PUNCH_R: 0,
    };
    this.rearmed = {
      JUMP: true,
      ASSIST_JUMP: true,
    };
  }

  async init() {
    this.onStatus("正在載入 MediaPipe PoseLandmarker Full 開源模型...");
    const { FilesetResolver, PoseLandmarker } = await import(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm"
    );
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
    try {
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      this.delegate = "GPU";
    } catch (err) {
      console.warn("GPU delegate failed, falling back to CPU:", err);
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      this.delegate = "CPU";
    }
    this.onStatus(`MediaPipe Full 模型就緒 (${this.delegate})`);
  }

  attach(videoEl, canvasEl) {
    this.video = videoEl;
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastVideoTime = -1;
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  updateConfig(partial) {
    Object.assign(this.config, partial);
  }

  startCalibration(durationMs = 3000) {
    this.calibrating = true;
    this.calibStartMs = performance.now();
    this.calibDurationMs = durationMs;
    this.calibSamples = [];
    this.baseline = null;
    this.resetFilterState();
    this.onCalibrationUpdate({
      phase: "counting",
      remainingSec: Math.ceil(durationMs / 1000),
      progress: 0,
      sampleCount: 0,
    });
  }

  resetFilterState() {
    this.prevTs = 0;
    this.filt = { shoulderY: null, midX: null };
    this.prevShoulderY = null;
    this.pendingLean = null;
    this.armHistory = { L: [], R: [] };
    this.punchRecovery = { L: null, R: null };
    this.guardBlockUntil = 0;
    this.guardHoldFrames = 0;
    this.guardEmitCooldownUntil = 0;
    for (const k of Object.keys(this.states)) this.states[k] = false;
    for (const k of Object.keys(this.latchUntil)) {
      this.latchUntil[k] = 0;
      this.cooldownUntil[k] = 0;
    }
    this.rearmed = { JUMP: true, ASSIST_JUMP: true };
  }

  loop = () => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);

    if (
      !this.landmarker ||
      !this.video ||
      this.video.readyState < 2 ||
      this.video.videoWidth === 0
    ) {
      return;
    }

    if (this.video.currentTime === this.lastVideoTime) {
      return;
    }
    this.lastVideoTime = this.video.currentTime;

    const now = performance.now();
    // Sync overlay canvas resolution to video stream
    if (
      this.canvas.width !== this.video.videoWidth ||
      this.canvas.height !== this.video.videoHeight
    ) {
      this.canvas.width = this.video.videoWidth;
      this.canvas.height = this.video.videoHeight;
    }

    const t0 = performance.now();
    const result = this.landmarker.detectForVideo(this.video, now);
    this.lastInferMs = performance.now() - t0;

    // Rolling FPS over last 1s
    this.fpsSamples.push(now);
    while (this.fpsSamples.length > 0 && now - this.fpsSamples[0] > 1000) {
      this.fpsSamples.shift();
    }
    const fps = this.fpsSamples.length;

    const lm = result.landmarks?.[0] || null;
    const wlm = result.worldLandmarks?.[0] || null;

    let telemetry = null;
    if (lm && wlm) {
      if (this.calibrating) {
        this.handleCalibration(lm, wlm, now);
      } else if (this.baseline) {
        telemetry = this.detectActions(lm, wlm, now);
      }
    } else if (this.calibrating) {
      const elapsed = now - this.calibStartMs;
      const remain = Math.max(0, (this.calibDurationMs - elapsed) / 1000);
      this.onCalibrationUpdate({
        phase: "counting",
        remainingSec: Math.ceil(remain),
        progress: Math.min(1, elapsed / this.calibDurationMs),
        sampleCount: this.calibSamples.length,
        warning: "畫面中未偵測到完整肩膀，請往後站一步",
      });
    }

    if (this.config.drawOverlay !== false) this.drawOverlay(lm);

    this.onFrame({
      fps,
      inferMs: this.lastInferMs,
      hasPose: Boolean(lm),
      calibrated: Boolean(this.baseline),
      calibrating: this.calibrating,
      states: { ...this.states },
      telemetry,
      delegate: this.delegate,
    });
  };

  handleCalibration(lm, wlm, now) {
    const elapsed = now - this.calibStartMs;
    const progress = Math.min(1, elapsed / this.calibDurationMs);
    const remainingSec = Math.max(
      0,
      Math.ceil((this.calibDurationMs - elapsed) / 1000)
    );

    const ls = lm[11];
    const rs = lm[12];
    const nose = lm[0];
    const valid =
      ls &&
      rs &&
      (ls.visibility ?? 1) > 0.5 &&
      (rs.visibility ?? 1) > 0.5;

    // Collect samples during the final 2.0 seconds (after user gets into stance)
    if (valid && elapsed >= this.calibDurationMs * 0.33) {
      const sw = Math.hypot(ls.x - rs.x, ls.y - rs.y);
      if (sw > 0.04) {
        this.calibSamples.push({
          shoulderY: (ls.y + rs.y) / 2,
          midX: (ls.x + rs.x) / 2,
          shoulderWidth: sw,
          leftDir: Math.sign(ls.x - rs.x) || 1,
          noseY: nose ? nose.y : (ls.y + rs.y) / 2 - sw * 0.45,
          depthL: -(wlm[15].z - wlm[11].z),
          depthR: -(wlm[16].z - wlm[12].z),
        });
      }
    }

    if (elapsed >= this.calibDurationMs) {
      this.calibrating = false;
      if (this.calibSamples.length < 5) {
        this.onCalibrationUpdate({
          phase: "failed",
          message: "校準失敗：有效骨架幀數不足，請確保上半身在鏡頭畫面中並重試",
        });
        return;
      }
      const avg = (key) =>
        this.calibSamples.reduce((s, item) => s + item[key], 0) /
        this.calibSamples.length;

      this.baseline = {
        shoulderY: avg("shoulderY"),
        midX: avg("midX"),
        shoulderWidth: avg("shoulderWidth"),
        leftDir: Math.sign(avg("leftDir")) || 1,
        noseY: avg("noseY"),
        depthL: avg("depthL"),
        depthR: avg("depthR"),
      };
      this.resetFilterState();
      this.onCalibrationUpdate({
        phase: "done",
        baseline: { ...this.baseline },
        sampleCount: this.calibSamples.length,
      });
    } else {
      this.onCalibrationUpdate({
        phase: "counting",
        remainingSec,
        progress,
        sampleCount: this.calibSamples.length,
      });
    }
  }

  detectActions(lm, wlm, now) {
    const dt = this.prevTs ? Math.max(0.012, (now - this.prevTs) / 1000) : 1 / 30;
    this.prevTs = now;

    const ls = lm[11];
    const rs = lm[12];
    const lw = lm[15];
    const rw = lm[16];
    const nose = lm[0];

    const sw = this.baseline.shoulderWidth;
    const rawShoulderY = (ls.y + rs.y) / 2;
    const rawMidX = (ls.x + rs.x) / 2;

    // World landmarks Z: negative is toward camera -> invert so positive = forward reach (meters)
    const rawDepthL = -(wlm[15].z - wlm[11].z);
    const rawDepthR = -(wlm[16].z - wlm[12].z);

    // Light EMA smoothing on torso only (keep punch Z raw for snappy jab velocity)
    const alpha = 0.48;
    const ema = (prev, val) => (prev === null ? val : prev * (1 - alpha) + val * alpha);
    const shoulderY = (this.filt.shoulderY = ema(this.filt.shoulderY, rawShoulderY));
    const midX = (this.filt.midX = ema(this.filt.midX, rawMidX));

    const upDisp = (this.baseline.shoulderY - shoulderY) / sw; // positive = higher than baseline
    const downDisp = -upDisp; // positive = lower than baseline
    const upVel =
      this.prevShoulderY !== null
        ? (this.prevShoulderY - shoulderY) / dt / sw
        : 0;
    this.prevShoulderY = shoulderY;

    const elbowAngleL = angleDeg3D(wlm[11], wlm[13], wlm[15]);
    const elbowAngleR = angleDeg3D(wlm[12], wlm[14], wlm[16]);

    // Allow a longer wind-up for deliberate boxing punches.
    const analyzeArm = (side, wrist, depth, angle) => {
      const hist = this.armHistory[side];
      // Subtract this frame's shoulder center so a lean doesn't look like a swing.
      // Positive x always points toward the same side as the tracked hand.
      const dir = side === "L" ? this.baseline.leftDir : -this.baseline.leftDir;
      const x = (wrist.x - rawMidX) * dir / sw;
      const y = (wrist.y - rawShoulderY) / sw;
      const visible = (wrist.visibility ?? 1) > 0.45;
      // A wrist may briefly disappear behind the fist during a straight.
      if (this.config.boxing) {
        if (hist.length && now - hist[hist.length - 1].ts > 250) hist.length = 0;
      } else if (!visible) hist.length = 0;
      const sample = { ts: now, depth, angle, x, y };
      if (visible) hist.push(sample);
      const historyMs = this.config.boxing ? 500 : 350;
      while (hist.length && now - hist[0].ts > historyMs) {
        hist.shift();
      }
      let minDepth = depth;
      let minAngle = angle;
      let refSample = hist[0] ?? sample;
      let inward = 0;
      // How far the wrist has climbed recently, in shoulder widths.
      let rise = 0;
      for (const s of hist) {
        if (s.depth < minDepth) minDepth = s.depth;
        if (s.angle < minAngle) minAngle = s.angle;
        // Pick sample closest to ~70ms ago for clean, noise-resistant velocity
        if (now - s.ts >= 55) refSample = s;
        // Track fast horizontal travel in shoulder widths, not screen pixels.
        const age = now - s.ts;
        if (age >= 30 && age <= 300) rise = Math.max(rise, s.y - y);
        if (age >= 30 && age <= 200 && Math.abs(s.y - y) <= 0.32 &&
            s.x - x >= 2.4 * age / 1000) {
          inward = Math.max(inward, s.x - x);
        }
      }
      const winDt = Math.max(0.03, (now - refSample.ts) / 1000);
      const vel = (depth - refSample.depth) / winDt;
      const thrust = depth - minDepth;
      const angleGain = angle - minAngle;
      return { depth, vel, thrust, angle, angleGain, visible, x, y, inward, rise };
    };

    const armL = analyzeArm("L", lw, rawDepthL, elbowAngleL);
    const armR = analyzeArm("R", rw, rawDepthR, elbowAngleR);

    // ---------------------------------------------------------
    // 1. DUCK (continuous with hysteresis)
    // ---------------------------------------------------------
    const duckEnter = this.config.duckDisp;
    const duckExit = duckEnter * 0.72;
    const prevDuck = this.states.DUCK;
    if (!this.states.DUCK && downDisp > duckEnter) {
      this.states.DUCK = true;
    } else if (this.states.DUCK && downDisp < duckExit) {
      this.states.DUCK = false;
    }
    if (this.states.DUCK && !prevDuck) this.emitAction("DUCK", { downDisp });

    const lwVis = lw.visibility ?? 1;
    const rwVis = rw.visibility ?? 1;
    const noseY = nose ? nose.y : shoulderY - sw * 0.45;
    const faceX = nose?.x ?? rawMidX;
    const leftDir = this.baseline.leftDir;
    const faceOffset = (wrist, dir) => (wrist.x - faceX) * dir / sw;

    // Hands on the crown: the wrists sit near the temples and the elbows
    // flare out beyond the shoulders. Use the visible bend in the image
    // rather than estimated Z angles when both forearms point inward.
    // Sensitivity loosens only boxing thresholds. ease > 1 is more sensitive.
    const ease = this.config.boxing ? (this.config.sensitivity ?? 1) : 1;
    const guardEase = Math.max(0, (ease - 1) * 0.25);
    const onCrown = (wrist, elbow, dir) => {
      const margin = this.states.GUARD ? 0.08 : guardEase;
      const side = faceOffset(wrist, dir);
      const height = (noseY - wrist.y) / sw;
      return (elbow.visibility ?? 1) > 0.45 &&
        side >= -0.08 - margin && side <= 0.48 + margin &&
        height >= 0.02 - margin && height <= 0.78 + margin &&
        elbow.y <= rawShoulderY + (0.06 + margin) * sw &&
        faceOffset(elbow, dir) >= 0.65 - margin &&
        (elbow.x - wrist.x) * dir >= (0.26 - margin) * sw;
    };
    const crownGuard = this.config.boxing && lwVis > 0.45 && rwVis > 0.45 &&
      onCrown(lw, lm[13], leftDir) && onCrown(rw, lm[14], -leftDir);

    // The fist can cover the eyes while the wrist is still just below the nose.
    // Only the original, tight forehead pose can preempt a punch. In the wider
    // band, let the existing jab/swing checks run before accepting guard.
    const coversHead = (wrist, elbow, dir, tight) => {
      const margin = this.states.GUARD ? 0.08 : guardEase;
      // Keep the lower edge tight: fists resting at the chin must drop the
      // guard, and must not raise it. Only a small hysteresis applies there.
      const low = this.states.GUARD ? 0.04 : 0;
      const side = faceOffset(wrist, dir);
      const height = (noseY - wrist.y) / sw;
      return side >= (tight ? 0.02 : -0.04) - margin &&
        side <= (tight ? 0.42 : 0.52) + margin &&
        height >= (tight ? 0.08 : -0.12) - low &&
        height <= (tight ? 0.62 : 0.76) + margin &&
        elbow.y - wrist.y >= ((tight ? 0.25 : 0.18) - margin) * sw &&
        Math.abs(elbow.x - wrist.x) <= ((tight ? 0.45 : 0.55) + margin) * sw;
    };
    const bothCover = (tight) =>
      coversHead(lw, lm[13], leftDir, tight) && coversHead(rw, lm[14], -leftDir, tight);
    const headGuard = this.config.boxing && lwVis > 0.45 && rwVis > 0.45 &&
      Math.max(armL.angle, armR.angle) < (this.states.GUARD ? 142 : 130 + guardEase * 60) &&
      bothCover(false);
    const foreheadGuard = headGuard && bothCover(true);

    // Raising both fists into a guard moves both arms at once, and the
    // leading hand can pass the jab thresholds before the other reaches the
    // face. A real punch moves one hand while the other holds still, so
    // matching motion of both arms blocks new punches for a moment. The
    // trailing hand needs less travel because it starts a little later.
    const climbs = (lead, trail) => lead.visible && trail.visible &&
      lead.rise >= 0.25 && trail.rise >= 0.12;
    const pushes = (a) => a.visible && a.vel >= 0.45;
    if (this.config.boxing && (climbs(armL, armR) || climbs(armR, armL) ||
        (pushes(armL) && pushes(armR)))) {
      this.liftUntil = now + 250;
    }
    const lifting = now < (this.liftUntil ?? 0);

    // ---------------------------------------------------------
    // 2. Resolve punches before interpreting torso movement in this frame.
    // ---------------------------------------------------------
    const checkPunch = (side, wrist, arm, other) => {
      const key = side === "L" ? "PUNCH_L" : "PUNCH_R";
      const targetAngle = this.config.punchAngle ?? 130;
      this.states[key] = now < this.latchUntil[key];
      // A single hand moves from its own side toward the center. Exclude
      // simultaneous inward motion of both hands when taking a guard stance.
      const swing = arm.inward >= 0.45 && arm.x + arm.inward >= 0.28 &&
        arm.x <= 0.16 && arm.depth >= 0.08 && other.inward < 0.28;
      const recovery = this.punchRecovery[side];
      if (recovery) {
        if (arm.visible) recovery.peakAngle = Math.max(recovery.peakAngle, arm.angle);
        // A swing may have already triggered the forward path earlier in its arc.
        if (swing && now < this.cooldownUntil[key]) recovery.swing = true;
        const sideOffset = faceOffset(wrist, side === "L" ? leftDir : -leftDir);
        const nearChin = this.config.boxing && sideOffset >= 0.08 && sideOffset <= 0.55 &&
          wrist.y >= noseY + 0.1 * sw && wrist.y <= rawShoulderY + 0.12 * sw;
        if (handReturned(recovery, arm, now, nearChin)) {
          this.punchRecovery[side] = null;
          // Keep only the return sample. No momentum carries into the next punch.
          const hist = this.armHistory[side];
          hist.splice(0, hist.length - 1);
        }
        return;
      }

      // Discard the lift into guard so it cannot become a jab on release.
      if (crownGuard || foreheadGuard || lifting) {
        const hist = this.armHistory[side];
        hist.splice(0, hist.length - 1);
        return;
      }
      const inPunchZone =
        wrist.y >= noseY - 0.50 * sw && wrist.y <= shoulderY + 0.65 * sw;

      if (
        arm.visible &&
        inPunchZone &&
        now >= this.cooldownUntil[key] &&
        (this.config.boxing || !this.states.DUCK)
      ) {
        // Higher sensitivity lowers distances, speeds and angle gains, and
        // opens the elbow-angle limits a little. Travel needed for a slow,
        // controlled straight stays fixed so drifting hands remain quiet.
        const k = 1 / ease;
        const bend = (ease - 1) * 30;
        // Path 1: Clear elbow extension + forward wrist reach
        const elbowPunch =
          arm.angle >= targetAngle - bend &&
          arm.depth >= this.config.punchDepth * k &&
          (arm.angleGain >= 18 * k || arm.thrust >= 0.08 * k);

        // Path 2: Direct-into-camera jab where 2D foreshortening lowers angle slightly
        const zThrustPunch =
          arm.depth >= (this.config.punchDepth + 0.08) * k &&
          arm.thrust >= 0.09 * k &&
          arm.vel >= this.config.punchVel * k &&
          arm.angle >= 105 - bend;

        // Short, fast jabs often point straight into the lens. Require both
        // elbow opening and forward speed so a stationary high guard stays quiet.
        const shortJab = this.config.boxing && arm.angle >= 105 - bend &&
          arm.angleGain >= 14 * k && arm.depth >= 0.20 * k &&
          arm.thrust >= 0.065 * k && arm.vel >= 0.55 * k;
        // A deliberate straight can have low peak velocity or a foreshortened
        // elbow. Require both forward travel and extension from the same sample.
        const controlledStraight = this.config.boxing && arm.angle >= 110 - bend &&
          arm.depth >= 0.21 * k && this.armHistory[side].some(sample =>
            now - sample.ts >= 80 && arm.depth - sample.depth >= 0.10 &&
            arm.angle - sample.angle >= 16 && Math.abs(arm.y - sample.y) < 0.35);
        if (elbowPunch || zThrustPunch || shortJab || controlledStraight || swing) {
          this.punchRecovery[side] = {
            boxing: this.config.boxing, swing, peakDepth: arm.depth, peakAngle: arm.angle, ease,
            innerX: arm.x, guardSince: null,
          };
          this.cooldownUntil[key] = now + (this.config.boxing ? 120 : 220);
          this.latchUntil[key] = now + 280;
          this.states[key] = true;
          this.guardBlockUntil = now + (this.config.quickGuard ? (this.config.impactMs ?? 90) : 260);
          this.emitAction(key, {
            depth: arm.depth,
            angle: Math.round(arm.angle),
            gain: Math.round(arm.angleGain),
            thrust: arm.thrust,
          });
        }
      }
    };

    checkPunch("L", lw, armL, armR);
    checkPunch("R", rw, armR, armL);
    const punching = this.states.PUNCH_L || this.states.PUNCH_R;

    // 3. Keep established dodges. Brief torso rotation during a punch and
    // borderline lateral shifts need confirmation before starting a new one.
    const leanNorm = ((midX - this.baseline.midX) * this.baseline.leftDir) / sw;
    const leanEnter = this.config.leanThresh;
    const leanExit = leanEnter * 0.68;
    if (leanNorm < leanExit) this.states.LEAN_L = false;
    if (leanNorm > -leanExit) this.states.LEAN_R = false;

    const leanKey = leanNorm > 0 ? "LEAN_L" : "LEAN_R";
    const extent = Math.abs(leanNorm);
    if (extent <= leanEnter || this.states[leanKey]) {
      this.pendingLean = null;
    } else {
      if (this.pendingLean?.key !== leanKey || dt > 0.16) {
        this.pendingLean = { key: leanKey, since: now };
      }
      const clearLean = extent >= leanEnter * 1.35;
      const holdMs = punching ? (clearLean ? 90 : 180) : (clearLean ? 0 : 60);
      if (now - this.pendingLean.since >= holdMs) {
        this.states[leanKey] = true;
        this.pendingLean = null;
        this.emitAction(leanKey, { leanNorm });
      }
    }

    // 4. During the 280 ms punch latch, only the larger upward displacement
    // can trigger a physical jump. Assisted jumps remain independent.
    let jumpTriggered = false;
    // A landing can occur during cooldown. Never rearm on the way up.
    if (upDisp < 0.12 && upVel <= 0) this.rearmed.JUMP = true;
    if (now >= this.cooldownUntil.JUMP) {
      if (this.config.noJumpAssist) {
        const handsUp =
          lwVis > 0.45 &&
          rwVis > 0.45 &&
          lw.y < noseY - 0.05 * sw &&
          rw.y < noseY - 0.05 * sw;
        if (handsUp && this.rearmed.ASSIST_JUMP) {
          jumpTriggered = true;
          this.rearmed.ASSIST_JUMP = false;
        } else if (!handsUp) {
          this.rearmed.ASSIST_JUMP = true;
        }
      } else {
        const fastTakeoff =
          !punching && upVel >= this.config.jumpVel && upDisp >= this.config.jumpDisp;
        const highJump = upVel > 0.35 && upDisp >= Math.max(0.24, this.config.jumpDisp * 2.2);
        if (this.rearmed.JUMP && (fastTakeoff || highJump)) {
          jumpTriggered = true;
          this.rearmed.JUMP = false;
        }
      }
    }

    if (jumpTriggered) {
      this.cooldownUntil.JUMP = now + 420;
      this.latchUntil.JUMP = now + 380;
      this.emitAction("JUMP", { upVel, upDisp, assist: this.config.noJumpAssist });
    }
    this.states.JUMP = now < this.latchUntil.JUMP;

    // ---------------------------------------------------------
    // 5. GUARD (hysteresis + multi-frame debounce to eliminate boundary chatter)
    // ---------------------------------------------------------
    const handsDist = Math.hypot(lw.x - rw.x, lw.y - rw.y) / sw;
    const prevGuard = this.states.GUARD;

    const visOk = lwVis > 0.45 && rwVis > 0.45;
    // Boxing can guard as soon as the hands actually return. The longer
    // punch indicator is still used for jump and lean suppression.
    const punchBlocking = now < this.guardBlockUntil || (!this.config.quickGuard && punching);

    if (punchBlocking || !visOk) {
      this.guardHoldFrames = 0;
      this.states.GUARD = false;
    } else if (!prevGuard) {
      // Strong two-hand guards can enter immediately in the boxing game.
      const inEnterBand = this.config.boxing ? headGuard :
        lw.y >= noseY - 0.35 * sw &&
        lw.y <= shoulderY + 0.68 * sw &&
        rw.y >= noseY - 0.35 * sw &&
        rw.y <= shoulderY + 0.68 * sw &&
        Math.abs(lw.x - midX) <= 0.75 * sw &&
        Math.abs(rw.x - midX) <= 0.75 * sw;
      const elbowsEnter = armL.angle < 130 && armR.angle < 130;

      if (crownGuard || (inEnterBand && handsDist <= 1.20 && elbowsEnter)) {
        this.guardHoldFrames += 1;
        const clearGuard = crownGuard || (handsDist <= 0.85 && armL.angle < 115 && armR.angle < 115);
        const requiredFrames = this.config.quickGuard ? (clearGuard ? 1 : 2) : 3;
        if (this.guardHoldFrames >= requiredFrames) {
          this.states.GUARD = true;
          if (now >= this.guardEmitCooldownUntil) {
            this.guardEmitCooldownUntil = now + 350;
            this.emitAction("GUARD", {
              handsDist,
              angleL: Math.round(armL.angle),
              angleR: Math.round(armR.angle),
            });
          }
        }
      } else {
        this.guardHoldFrames = 0;
      }
    } else {
      // Wider EXIT thresholds (hysteresis) so holding guard stays rock-solid
      const inStayBand = this.config.boxing ? headGuard :
        lw.y >= noseY - 0.48 * sw &&
        lw.y <= shoulderY + 0.82 * sw &&
        rw.y >= noseY - 0.48 * sw &&
        rw.y <= shoulderY + 0.82 * sw &&
        Math.abs(lw.x - midX) <= 0.92 * sw &&
        Math.abs(rw.x - midX) <= 0.92 * sw;
      const elbowsStay = armL.angle < 142 && armR.angle < 142;

      if (!crownGuard && (!inStayBand || handsDist > 1.48 || !elbowsStay)) {
        this.guardHoldFrames = 0;
        this.states.GUARD = false;
      }
    }

    return {
      upVel,
      upDisp,
      downDisp,
      depthL: armL.depth,
      vDepthL: armL.vel,
      thrustL: armL.thrust,
      elbowAngleL,
      depthR: armR.depth,
      vDepthR: armR.vel,
      thrustR: armR.thrust,
      elbowAngleR,
      leanNorm,
      handsDist,
    };
  }

  emitAction(action, meta) {
    this.onAction({
      action,
      ts: Date.now(),
      meta,
    });
  }

  drawOverlay(lm) {
    if (!this.ctx || !this.canvas) return;
    const { width: w, height: h } = this.canvas;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    // Draw baseline reference crosshair when calibrated
    if (this.baseline) {
      const bx = this.baseline.midX * w;
      const by = this.baseline.shoulderY * h;
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      // Horizontal baseline shoulder line
      ctx.beginPath();
      ctx.moveTo(0, by);
      ctx.lineTo(w, by);
      ctx.stroke();
      // Vertical baseline center line
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx, h);
      ctx.stroke();
      ctx.restore();
    }

    if (!lm) return;

    // Draw skeleton bones
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = this.states.GUARD
      ? "#facc15"
      : this.states.PUNCH_L || this.states.PUNCH_R
      ? "#f43f5e"
      : "#34d399";

    for (const [i, j] of POSE_CONNECTIONS) {
      const a = lm[i];
      const b = lm[j];
      if (!a || !b) continue;
      if ((a.visibility ?? 1) < 0.35 || (b.visibility ?? 1) < 0.35) continue;
      ctx.beginPath();
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
      ctx.stroke();
    }

    // Highlight key joints (nose, shoulders, wrists)
    const keyPts = [0, 11, 12, 13, 14, 15, 16];
    for (const idx of keyPts) {
      const p = lm[idx];
      if (!p || (p.visibility ?? 1) < 0.35) continue;
      const isWrist = idx === 15 || idx === 16;
      ctx.fillStyle = isWrist ? "#fb7185" : "#38bdf8";
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, isWrist ? 8 : 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
