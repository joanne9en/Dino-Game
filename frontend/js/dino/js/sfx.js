"use strict";
// Retro 8-bit Web Audio synthesizer for Dino Dash (zero external audio files).
window.DinoSfx = (() => {
  let ctx = null;
  let noiseBuf = null;
  let muted = false;
  let bgmTimer = null;
  let bgmRunning = false;
  let bgmStep = 0;
  let nextNoteAt = 0;
  let bgmState = { speedRatio: 1, star: false, ice: false };
  let lastWarnAt = 0;

  try {
    muted = localStorage.getItem("dinoMuted") === "1";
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
    const len = Math.floor(ac.sampleRate * 0.5);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    return buf;
  }

  function tone(ac, {
    type = "square",
    freq = 440,
    endFreq = null,
    start = ac.currentTime,
    dur = 0.1,
    gain = 0.12,
    attack = 0.005,
  }) {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), start);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur);
    }
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + Math.min(attack, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(ac.destination);
    osc.start(start);
    osc.stop(start + dur + 0.01);
  }

  function burstNoise(ac, {
    start = ac.currentTime,
    dur = 0.12,
    gain = 0.14,
    filterType = "bandpass",
    freq = 1200,
    endFreq = null,
    q = 1.2,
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
    src.stop(start + dur + 0.01);
  }

  // Upbeat 16-step arcade chiptune runner BGM.
  const MELODY = [
    523.25, 0, 659.25, 0, 783.99, 659.25, 880.0, 0,
    783.99, 0, 659.25, 587.33, 523.25, 0, 587.33, 659.25,
    523.25, 0, 659.25, 783.99, 1046.5, 0, 880.0, 783.99,
    659.25, 783.99, 659.25, 587.33, 523.25, 0, 0, 0,
  ];
  const BASS = [
    130.81, 0, 196.0, 0, 146.83, 0, 196.0, 0,
    164.81, 0, 196.0, 0, 130.81, 146.83, 164.81, 196.0,
    130.81, 0, 196.0, 0, 174.61, 0, 220.0, 0,
    196.0, 0, 146.83, 0, 130.81, 0, 196.0, 0,
  ];
  const STAR_MELODY = [
    1046.5, 1318.5, 1567.98, 1318.5, 1174.66, 1396.91, 1760.0, 1396.91,
    1046.5, 1318.5, 1567.98, 2093.0, 1760.0, 1567.98, 1318.5, 1174.66,
  ];

  function scheduleBgm() {
    if (!bgmRunning || muted || document.hidden) return;
    const ac = ctx;
    if (!ac || ac.state !== "running") return;
    const horizon = ac.currentTime + 0.16;
    if (nextNoteAt < ac.currentTime) nextNoteAt = ac.currentTime + 0.02;

    while (nextNoteAt < horizon) {
      const idx = bgmStep;
      const star = bgmState.star;
      const ice = bgmState.ice;
      const baseBpm = star ? 190 : 134 + Math.min(34, (bgmState.speedRatio - 1) * 52);
      const bpm = ice && !star ? baseBpm * 0.72 : baseBpm;
      const stepDur = 60 / bpm / 2; // eighth-note pulse

      const lead = star
        ? STAR_MELODY[idx % STAR_MELODY.length]
        : MELODY[idx % MELODY.length];
      if (lead) {
        tone(ac, {
          type: star ? "square" : ice ? "sine" : "square",
          freq: ice && !star ? lead * 0.94 : lead,
          start: nextNoteAt,
          dur: stepDur * (star ? 0.72 : 0.68),
          gain: star ? 0.036 : 0.026,
          attack: 0.004,
        });
      }

      const bass = BASS[idx % BASS.length];
      if (bass) {
        tone(ac, {
          type: "triangle",
          freq: star ? bass * 2 : bass,
          start: nextNoteAt,
          dur: stepDur * 0.85,
          gain: 0.042,
          attack: 0.005,
        });
      }

      // Crisp retro hi-hat pulse on offbeats.
      if (idx % 2 === 1) {
        burstNoise(ac, {
          start: nextNoteAt,
          dur: 0.025,
          gain: star ? 0.022 : 0.013,
          filterType: "highpass",
          freq: 6200,
          q: 0.8,
        });
      }

      nextNoteAt += stepDur;
      bgmStep = (bgmStep + 1) % 32;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && ctx && ctx.state === "running") {
      ctx.suspend().catch(() => {});
    } else if (!document.hidden && !muted && bgmRunning && ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
      nextNoteAt = ctx.currentTime + 0.04;
    }
  });

  return {
    isMuted: () => muted,
    unlock() {
      ensure();
    },
    setMuted(value) {
      muted = Boolean(value);
      try {
        localStorage.setItem("dinoMuted", muted ? "1" : "0");
      } catch {}
      if (muted) {
        if (ctx && ctx.state === "running") ctx.suspend().catch(() => {});
      } else if (bgmRunning) {
        const ac = ensure();
        if (ac) nextNoteAt = ac.currentTime + 0.04;
      }
      return muted;
    },
    toggleMute() {
      return this.setMuted(!muted);
    },
    startBgm() {
      bgmRunning = true;
      bgmStep = 0;
      const ac = ensure();
      if (ac) nextNoteAt = ac.currentTime + 0.04;
      if (!bgmTimer) bgmTimer = setInterval(scheduleBgm, 60);
    },
    stopBgm() {
      bgmRunning = false;
      if (bgmTimer) {
        clearInterval(bgmTimer);
        bgmTimer = null;
      }
    },
    setBgmState(state) {
      bgmState = { ...bgmState, ...state };
    },
    jump() {
      const ac = ensure();
      if (!ac) return;
      tone(ac, { type: "square", freq: 245, endFreq: 640, dur: 0.11, gain: 0.1 });
    },
    land() {
      const ac = ensure();
      if (!ac) return;
      tone(ac, { type: "triangle", freq: 118, endFreq: 56, dur: 0.045, gain: 0.08 });
    },
    coin(isDouble = false) {
      const ac = ensure();
      if (!ac) return;
      const now = ac.currentTime;
      tone(ac, { type: "square", freq: 987.77, start: now, dur: 0.06, gain: 0.09 });
      tone(ac, { type: "square", freq: 1318.51, start: now + 0.055, dur: 0.12, gain: 0.095 });
      if (isDouble) {
        tone(ac, { type: "triangle", freq: 1975.53, start: now + 0.09, dur: 0.14, gain: 0.09 });
      }
    },
    powerup(key) {
      const ac = ensure();
      if (!ac) return;
      const now = ac.currentTime;
      if (key === "ice") {
        [1174.66, 880, 698.46, 523.25].forEach((f, i) =>
          tone(ac, { type: "sine", freq: f, start: now + i * 0.045, dur: 0.12, gain: 0.12 }));
      } else if (key === "fog") {
        burstNoise(ac, { start: now, dur: 0.28, gain: 0.12, filterType: "lowpass", freq: 950, endFreq: 240 });
        tone(ac, { type: "triangle", freq: 280, endFreq: 165, start: now, dur: 0.25, gain: 0.09 });
      } else if (key === "star") {
        [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) =>
          tone(ac, { type: "square", freq: f, start: now + i * 0.04, dur: 0.09, gain: 0.1 }));
      } else if (key === "shield") {
        [523.25, 783.99, 1046.5, 1318.51].forEach((f, i) =>
          tone(ac, { type: "triangle", freq: f, start: now + i * 0.045, dur: 0.14, gain: 0.13 }));
      } else {
        [440, 554.37, 659.25, 880].forEach((f, i) =>
          tone(ac, { type: "square", freq: f, start: now + i * 0.045, dur: 0.1, gain: 0.095 }));
      }
    },
    warnTick() {
      const ac = ensure();
      if (!ac) return;
      const nowMs = performance.now();
      if (nowMs - lastWarnAt < 260) return;
      lastWarnAt = nowMs;
      tone(ac, { type: "sine", freq: 920, endFreq: 740, dur: 0.038, gain: 0.05 });
    },
    shieldBreak() {
      const ac = ensure();
      if (!ac) return;
      const now = ac.currentTime;
      burstNoise(ac, { start: now, dur: 0.22, gain: 0.2, filterType: "bandpass", freq: 2400, endFreq: 480, q: 1.5 });
      tone(ac, { type: "triangle", freq: 1180, endFreq: 320, start: now, dur: 0.16, gain: 0.14 });
      tone(ac, { type: "square", freq: 520, endFreq: 130, start: now + 0.04, dur: 0.19, gain: 0.1 });
    },
    hit() {
      const ac = ensure();
      if (!ac) return;
      const now = ac.currentTime;
      burstNoise(ac, { start: now, dur: 0.24, gain: 0.24, filterType: "lowpass", freq: 1400, endFreq: 180 });
      tone(ac, { type: "sawtooth", freq: 290, endFreq: 68, start: now, dur: 0.26, gain: 0.16 });
      tone(ac, { type: "square", freq: 180, endFreq: 55, start: now + 0.08, dur: 0.22, gain: 0.12 });
    },
    revive() {
      const ac = ensure();
      if (!ac) return;
      const now = ac.currentTime;
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) =>
        tone(ac, { type: "square", freq: f, start: now + i * 0.055, dur: 0.14, gain: 0.11 }));
    },
    levelUp() {
      const ac = ensure();
      if (!ac) return;
      const now = ac.currentTime;
      [783.99, 987.77, 1174.66].forEach((f, i) =>
        tone(ac, { type: "square", freq: f, start: now + i * 0.05, dur: 0.11, gain: 0.09 }));
    },
    countdown(go = false) {
      const ac = ensure();
      if (!ac) return;
      if (go) {
        const now = ac.currentTime;
        tone(ac, { type: "square", freq: 880, start: now, dur: 0.22, gain: 0.12 });
        tone(ac, { type: "triangle", freq: 1318.51, start: now + 0.05, dur: 0.25, gain: 0.11 });
      } else {
        tone(ac, { type: "square", freq: 440, dur: 0.09, gain: 0.1 });
      }
    },
    result(outcome) {
      const ac = ensure();
      if (!ac) return;
      const now = ac.currentTime;
      if (outcome === "win") {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          tone(ac, { type: "square", freq: f, start: now + i * 0.09, dur: i === 3 ? 0.36 : 0.12, gain: 0.11 }));
      } else if (outcome === "lose") {
        [392.0, 369.99, 349.23, 293.66].forEach((f, i) =>
          tone(ac, { type: "sawtooth", freq: f, start: now + i * 0.13, dur: i === 3 ? 0.36 : 0.14, gain: 0.09 }));
      } else {
        tone(ac, { type: "triangle", freq: 440, start: now, dur: 0.14, gain: 0.1 });
        tone(ac, { type: "triangle", freq: 523.25, start: now + 0.14, dur: 0.2, gain: 0.1 });
      }
    },
  };
})();
