// Web Audio API sound effects engine for Pixel Boxing + 12/24 custom BGM player.
let ctx = null;
let noiseBuf = null;
let muted = false;
let track = null;
let trackDesired = false;

try {
  muted = localStorage.getItem("boxingMuted") === "1";
} catch {}

function ensure() {
  if (muted) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

function noise(ac) {
  if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
  const len = Math.floor(ac.sampleRate * 0.6);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

function tone(ac, {
  type = "triangle",
  freq = 440,
  endFreq = null,
  start = ac.currentTime,
  dur = 0.12,
  gain = 0.18,
  attack = 0.004,
}) {
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freq), start);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur);
  }
  g.gain.setValueAtTime(0.0001, start);
  g.gain.linearRampToValueAtTime(gain, start + Math.min(attack, dur * 0.35));
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(start);
  osc.stop(start + dur + 0.015);
}

function burstNoise(ac, {
  start = ac.currentTime,
  dur = 0.12,
  gain = 0.18,
  filterType = "bandpass",
  freq = 1200,
  endFreq = null,
  q = 1.1,
}) {
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const flt = ac.createBiquadFilter();
  flt.type = filterType;
  flt.frequency.setValueAtTime(freq, start);
  if (endFreq !== null) {
    flt.frequency.exponentialRampToValueAtTime(Math.max(60, endFreq), start + dur);
  }
  flt.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(flt).connect(g).connect(ac.destination);
  src.start(start);
  src.stop(start + dur + 0.015);
}

function getTrack() {
  if (!track) {
    track = new Audio(new URL("goodmusic.mp4", import.meta.url));
    track.loop = true;
    track.preload = "auto";
    track.volume = 0.52;
  }
  return track;
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (track && !track.paused) track.pause();
  } else if (trackDesired && !muted && track) {
    track.play().catch(() => {});
  }
});

export const BoxingSfx = {
  isMuted: () => muted,

  unlock() {
    ensure();
  },

  setMuted(value) {
    muted = Boolean(value);
    try {
      localStorage.setItem("boxingMuted", muted ? "1" : "0");
    } catch {}
    if (muted) {
      if (track && !track.paused) track.pause();
    } else {
      ensure();
      if (trackDesired) getTrack().play().catch(() => {});
    }
    return muted;
  },

  toggleMute() {
    return this.setMuted(!muted);
  },

  playTrack(restart = false) {
    trackDesired = true;
    const audio = getTrack();
    if (restart) {
      try {
        audio.currentTime = 0;
      } catch {}
    }
    if (!muted) audio.play().catch(() => {});
  },

  pauseTrack() {
    trackDesired = false;
    if (track && !track.paused) track.pause();
  },

  stopTrack() {
    trackDesired = false;
    if (track) {
      track.pause();
      try {
        track.currentTime = 0;
      } catch {}
    }
  },

  whoosh(side = "PUNCH_L") {
    const ac = ensure();
    if (!ac) return;
    const hi = side === "PUNCH_L" ? 1050 : 880;
    const lo = side === "PUNCH_L" ? 310 : 250;
    burstNoise(ac, { dur: 0.11, gain: 0.12, filterType: "bandpass", freq: hi, endFreq: lo, q: 1.5 });
  },

  hit(byMe = true, heavy = false) {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    if (byMe) {
      // Crisp, punchy arcade impact.
      tone(ac, {
        type: "sine",
        freq: heavy ? 175 : 150,
        endFreq: heavy ? 32 : 40,
        start: now,
        dur: heavy ? 0.22 : 0.14,
        gain: heavy ? 0.34 : 0.26,
      });
      burstNoise(ac, {
        start: now,
        dur: heavy ? 0.15 : 0.09,
        gain: heavy ? 0.28 : 0.21,
        filterType: "bandpass",
        freq: 1750,
        endFreq: 420,
        q: 0.9,
      });
      tone(ac, {
        type: "triangle",
        freq: 290,
        endFreq: 95,
        start: now,
        dur: 0.08,
        gain: 0.14,
      });
    } else {
      // Heavier low-end body thud when player takes a punch.
      tone(ac, {
        type: "sine",
        freq: 112,
        endFreq: 30,
        start: now,
        dur: 0.2,
        gain: 0.3,
      });
      burstNoise(ac, {
        start: now,
        dur: 0.13,
        gain: 0.22,
        filterType: "lowpass",
        freq: 920,
        endFreq: 190,
      });
    }
  },

  block() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    tone(ac, { type: "triangle", freq: 340, endFreq: 160, start: now, dur: 0.08, gain: 0.2 });
    tone(ac, { type: "square", freq: 620, endFreq: 430, start: now, dur: 0.055, gain: 0.09 });
    burstNoise(ac, { start: now, dur: 0.07, gain: 0.13, filterType: "bandpass", freq: 1100, q: 1.8 });
  },

  exhausted() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    tone(ac, { type: "sawtooth", freq: 410, endFreq: 270, start: now, dur: 0.12, gain: 0.11 });
    tone(ac, { type: "sawtooth", freq: 270, endFreq: 165, start: now + 0.11, dur: 0.16, gain: 0.11 });
  },

  windup() {
    const ac = ensure();
    if (!ac) return;
    tone(ac, { type: "triangle", freq: 290, endFreq: 450, dur: 0.075, gain: 0.065 });
  },

  countdown() {
    const ac = ensure();
    if (!ac) return;
    tone(ac, { type: "square", freq: 420, dur: 0.09, gain: 0.12 });
  },

  bell(rings = 1) {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    const partials = [
      [840, 0.15, 0.72],
      [1295, 0.1, 0.58],
      [2060, 0.07, 0.44],
      [2940, 0.045, 0.32],
    ];
    for (let r = 0; r < rings; r++) {
      const t0 = now + r * 0.2;
      for (const [freq, gain, dur] of partials) {
        tone(ac, { type: "sine", freq, start: t0, dur, gain, attack: 0.002 });
      }
    }
  },

  ko() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    tone(ac, { type: "sine", freq: 135, endFreq: 26, start: now, dur: 0.48, gain: 0.36 });
    burstNoise(ac, { start: now, dur: 0.28, gain: 0.25, filterType: "lowpass", freq: 1200, endFreq: 150 });
    setTimeout(() => this.bell(3), 180);
  },

  victory() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    const notes = [
      [523.25, 0, 0.11],
      [659.25, 0.1, 0.11],
      [783.99, 0.2, 0.11],
      [1046.5, 0.31, 0.44],
    ];
    for (const [freq, offset, dur] of notes) {
      tone(ac, { type: "square", freq, start: now + offset, dur, gain: 0.1 });
      tone(ac, { type: "triangle", freq: freq * 0.5, start: now + offset, dur, gain: 0.11 });
    }
  },

  defeat() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    [392.0, 369.99, 349.23, 293.66].forEach((f, i) => {
      tone(ac, {
        type: "sawtooth",
        freq: f,
        endFreq: i === 3 ? f * 0.86 : null,
        start: now + i * 0.14,
        dur: i === 3 ? 0.42 : 0.15,
        gain: 0.09,
      });
    });
  },

  draw() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    tone(ac, { type: "triangle", freq: 440, start: now, dur: 0.16, gain: 0.12 });
    tone(ac, { type: "triangle", freq: 523.25, start: now + 0.15, dur: 0.26, gain: 0.12 });
  },

  // --- 12/24 Jujutsu Special Mode SFX ---
  blackFlash() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    // Sub-bass shockwave + violent electric crackle.
    tone(ac, { type: "sine", freq: 185, endFreq: 24, start: now, dur: 0.42, gain: 0.38 });
    burstNoise(ac, { start: now, dur: 0.24, gain: 0.3, filterType: "highpass", freq: 1800, endFreq: 420 });
    [1680, 2340, 1120, 2950].forEach((f, i) => {
      tone(ac, {
        type: "sawtooth",
        freq: f,
        endFreq: f * 0.35,
        start: now + i * 0.025,
        dur: 0.09,
        gain: 0.1,
      });
    });
  },

  domainWarn() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    for (let i = 0; i < 3; i++) {
      tone(ac, { type: "sawtooth", freq: 520, endFreq: 780, start: now + i * 0.18, dur: 0.12, gain: 0.1 });
    }
  },

  domainExpand(who = "GOJO") {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    if (who === "GOJO") {
      // Infinite Void: cosmic low swell + shimmering crystalline chord.
      tone(ac, { type: "sine", freq: 72, endFreq: 144, start: now, dur: 0.75, gain: 0.24, attack: 0.12 });
      [587.33, 880, 1174.66, 1760].forEach((f, i) => {
        tone(ac, {
          type: "sine",
          freq: f,
          start: now + 0.08 + i * 0.04,
          dur: 0.9,
          gain: 0.08,
          attack: 0.06,
        });
      });
    } else {
      // Malevolent Shrine: ominous dark temple gong + low dread rumble.
      tone(ac, { type: "sawtooth", freq: 92, endFreq: 55, start: now, dur: 0.8, gain: 0.18, attack: 0.04 });
      [196, 277.18, 415.3].forEach((f) => {
        tone(ac, { type: "triangle", freq: f, endFreq: f * 0.94, start: now, dur: 0.85, gain: 0.11 });
      });
      burstNoise(ac, { start: now, dur: 0.35, gain: 0.16, filterType: "lowpass", freq: 700, endFreq: 180 });
    }
  },

  hollowPurple() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    // Phase 1 (0.0-0.85s): Blue & Red dual energy hum rising + electric tension.
    tone(ac, { type: "sine", freq: 180, endFreq: 760, start: now, dur: 0.85, gain: 0.16, attack: 0.08 });
    tone(ac, { type: "triangle", freq: 270, endFreq: 1140, start: now, dur: 0.85, gain: 0.14, attack: 0.08 });
    // Phase 2 (0.85-1.15s): Singularity compression harmonic spike.
    tone(ac, { type: "sawtooth", freq: 520, endFreq: 1480, start: now + 0.85, dur: 0.28, gain: 0.12 });
    // Phase 3 (1.15s): Cataclysmic violet shockwave explosion!
    tone(ac, { type: "sine", freq: 175, endFreq: 24, start: now + 1.15, dur: 0.82, gain: 0.4 });
    burstNoise(ac, { start: now + 1.15, dur: 0.65, gain: 0.28, filterType: "bandpass", freq: 1650, endFreq: 210, q: 0.75 });
  },

  slash() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    burstNoise(ac, { start: now, dur: 0.09, gain: 0.16, filterType: "highpass", freq: 3800, endFreq: 1200 });
    tone(ac, { type: "sawtooth", freq: 2100, endFreq: 520, start: now, dur: 0.07, gain: 0.07 });
  },

  curtainDrop() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    tone(ac, { type: "sine", freq: 130, endFreq: 46, start: now, dur: 0.65, gain: 0.24, attack: 0.04 });
    burstNoise(ac, { start: now, dur: 0.42, gain: 0.14, filterType: "lowpass", freq: 720, endFreq: 160 });
  },

  warpIn() {
    const ac = ensure();
    if (!ac) return;
    const now = ac.currentTime;
    tone(ac, { type: "sine", freq: 260, endFreq: 1180, start: now, dur: 0.28, gain: 0.15 });
    tone(ac, { type: "triangle", freq: 520, endFreq: 1560, start: now + 0.06, dur: 0.26, gain: 0.12 });
  },
};
