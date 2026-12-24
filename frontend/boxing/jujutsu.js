// 12/24 Shinjuku Showdown Special Mode: Gojo Satoru vs Ryomen Sukuna.
// Full-body pixel sprites, Shinjuku battlefield ring, JJK anime entrance, Black Flash & Domain Expansion.
import { advancePunch, fighter } from "./match.js";
import { loadSprite } from "./portrait.js";

export const JUJUTSU_ROSTER = {
  GOJO: {
    id: "GOJO",
    name: "五條悟",
    title: "現代最強",
    domainName: "領域展開 · 無量空處",
    color: "#4df3ff",
    accent: "#b84dff",
    introQuote: "「沒事的，因為你很弱。」",
    winQuote: "「會贏喔。」—— 現代最強 獲勝！",
  },
  SUKUNA: {
    id: "SUKUNA",
    name: "兩面宿儺",
    title: "詛咒之王",
    domainName: "領域展開 · 伏魔御廚子",
    color: "#ff3355",
    accent: "#ff8c42",
    introQuote: "「讓我見識一下，現代最強的實力！」",
    winQuote: "「你只不過是生在沒有我的時代的凡夫罷了。」—— 史上最強 獲勝！",
  },
};

export const JJK_INTRO_DURATION = 3.25;

const MAX_HP = 150;
const ROUND_TIME = 90;
const BLOCK_COST = 24;
const PUNCH_DURATION = 0.4;
const INPUT_BUFFER = 0.1;
const DOMAIN_DURATION = 4.9;
const DOMAIN_WARN = 1.25;
const GUARD_SEAL_TIME = 1.0;

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Preload custom full-body sprites & Shinjuku battlefield ring (non-blocking fallback if slow).
const assets = {
  ring: null,
  gojoBlindfold: null,
  gojoSixEyes: null,
  sukuna: null,
};

await Promise.all([
  loadSprite("shinjuku_ring.webp").then((im) => (assets.ring = im)).catch(() => {}),
  loadSprite("gojo_blindfold.png").then((im) => (assets.gojoBlindfold = im)).catch(() => {}),
  loadSprite("gojo_sixeyes.png").then((im) => (assets.gojoSixEyes = im)).catch(() => {}),
  loadSprite("sukuna.png").then((im) => (assets.sukuna = im)).catch(() => {}),
]);

function getSprite(who, awakened) {
  if (who === "GOJO") return awakened ? assets.gojoSixEyes : assets.gojoBlindfold;
  return assets.sukuna;
}

function makeSpecialFighter(who) {
  return {
    ...fighter(),
    hp: MAX_HP,
    maxHp: MAX_HP,
    who,
    energy: 25,
    combo: 0,
    lastBlockAt: -9,
    stun: 0,
    awakened: false,
  };
}

function drainGuard(player, cost) {
  player.stamina = Math.max(0, player.stamina - cost);
  if (!player.stamina) {
    player.guard = false;
    player.exhausted = true;
  }
}

export class JujutsuMatch {
  constructor(playerWho, onEvent) {
    this.playerWho = playerWho === "SUKUNA" ? "SUKUNA" : "GOJO";
    this.cpuWho = this.playerWho === "GOJO" ? "SUKUNA" : "GOJO";
    this.onEvent = onEvent;
    this.state = {
      players: [makeSpecialFighter(this.playerWho), makeSpecialFighter(this.cpuWho)],
      remaining: ROUND_TIME,
      over: false,
      special: {
        mode: "jujutsu",
        clock: 0,
        hitstop: 0,
        shake: 0,
        sealHold: 0,
        banner: null,
        blackFlash: null,
        domain: null,
        domainWarn: null,
        purple: null,
        slashes: [],
        punchAura: null,
      },
    };
    this.nextMove = 1.1;
    this.guardTime = 0;
    this.slashAccum = 0;
    this.shrineTick = 0;
    this.purpleFired = false;
  }

  send(event) {
    if (event.type === "action") this.act(0, event.action);
    if (event.type === "domain") this.tryDomain(0);
  }

  act(index, action) {
    const player = this.state.players[index];
    if (this.state.over) return;
    if (player.stun > 0) return;
    if (action === "IDLE") {
      player.guard = false;
      player.exhausted = false;
      if (index === 0) this.state.special.sealHold = 0;
      return;
    }
    if (player.exhausted) return;
    if (action === "GUARD") {
      if (player.stamina > 0) {
        player.punch = null;
        player.guard = true;
      }
      return;
    }
    if (!["PUNCH_L", "PUNCH_R"].includes(action) || player.guard) return;
    const domain = this.state.special.domain;
    const freeStamina = domain && domain.owner === index && domain.who === "GOJO";
    if (!freeStamina && player.stamina < 10) return;

    const current = player.punch;
    if (current) {
      if (current.elapsed >= PUNCH_DURATION - INPUT_BUFFER - 1e-9) current.next ??= action;
      return;
    }
    if (!freeStamina) player.stamina -= 10;
    player.thrown++;
    player.punch = { action, elapsed: 0 };
    if (index === 0 && domain && domain.owner === 0 && domain.who === "GOJO") {
      this.state.special.punchAura = {
        side: action === "PUNCH_L" ? "blue" : "red",
        time: 0,
        dur: 0.38,
      };
    }
  }

  tryDomain(index) {
    const sp = this.state.special;
    const player = this.state.players[index];
    if (this.state.over || sp.domain || sp.domainWarn || player.stun > 0) return false;
    if (player.energy < 100) return false;

    player.energy = 0;
    player.awakened = true;
    player.punch = null;
    player.guard = false;
    sp.sealHold = 0;
    this.purpleFired = false;
    this.shrineTick = 0.55;
    this.slashAccum = 0;

    const who = player.who;
    sp.domain = {
      owner: index,
      who,
      elapsed: 0,
      duration: DOMAIN_DURATION,
    };
    sp.banner = {
      text: JUJUTSU_ROSTER[who].domainName,
      sub: who === "GOJO" ? "INFINITE VOID" : "MALEVOLENT SHRINE",
      color: JUJUTSU_ROSTER[who].color,
      time: 0,
      dur: 1.5,
    };
    sp.shake = 0.42;

    if (who === "GOJO") {
      const target = this.state.players[1 - index];
      target.stun = index === 1 && target.guard ? 1.15 : 2.6;
      target.punch = null;
      target.windup = 0;
      player.stamina = 100;
    }

    this.onEvent({ type: "domain", owner: index, who });
    return true;
  }

  hit(index) {
    const sp = this.state.special;
    const attacker = this.state.players[index];
    const target = this.state.players[1 - index];
    const blocked = target.guard && target.stun <= 0;

    if (blocked) {
      drainGuard(target, BLOCK_COST);
      target.block = 0.24;
      target.blocks++;
      target.lastBlockAt = sp.clock;
      target.energy = Math.min(100, target.energy + 25);
      attacker.combo = 0;
      this.onEvent({ type: "hit", attacker: index, blocked: true });
      return;
    }

    attacker.combo++;
    const counterHit = sp.clock - attacker.lastBlockAt <= 1.25;
    const isBlackFlash = attacker.combo >= 3 || (index === 0 && counterHit && attacker.combo >= 1);
    const dmg = isBlackFlash ? 16 : 10;

    target.hp = Math.max(0, target.hp - dmg);
    target.hurt = isBlackFlash ? 0.36 : 0.25;
    target.combo = 0;
    attacker.landed++;

    if (target.hp <= MAX_HP * 0.5) target.awakened = true;
    if (attacker.hp <= MAX_HP * 0.5) attacker.awakened = true;

    attacker.energy = Math.min(100, attacker.energy + (isBlackFlash ? 28 : 22));
    target.energy = Math.min(100, target.energy + 12);

    if (isBlackFlash) {
      attacker.combo = 0;
      attacker.lastBlockAt = -9;
      sp.hitstop = 0.085;
      sp.shake = 0.45;
      sp.blackFlash = {
        time: 0,
        dur: 0.62,
        attacker: index,
        bolts: generateBolts(16),
      };
      sp.banner = {
        text: "⚡ 黑閃 BLACK FLASH ⚡",
        sub: index === 0 ? "咒力暴擊 1.6x" : "敵方黑閃衝擊！",
        color: "#ff2a4d",
        time: 0,
        dur: 0.85,
      };
      this.onEvent({ type: "black_flash", attacker: index });
    } else {
      this.onEvent({ type: "hit", attacker: index, blocked: false });
    }
  }

  triggerHollowPurple(owner) {
    const sp = this.state.special;
    sp.purple = { owner, time: 0, dur: 2.15, hitApplied: false };
    sp.banner = {
      text: "虛式 · 茈",
      sub: "HOLLOW PURPLE",
      color: "#d47aff",
      time: 0,
      dur: 1.5,
    };
    this.onEvent({ type: "hollow_purple", owner });
  }

  opponent(dt) {
    const sp = this.state.special;
    const cpu = this.state.players[1];
    if (cpu.stun > 0) return;

    if (!sp.domain && !sp.domainWarn && cpu.energy >= 100 && !cpu.windup && !cpu.punch) {
      sp.domainWarn = {
        owner: 1,
        who: cpu.who,
        elapsed: 0,
        duration: DOMAIN_WARN,
      };
      this.onEvent({ type: "domain_warn", who: cpu.who });
      return;
    }
    if (sp.domainWarn) return;

    if (cpu.windup > 0) {
      cpu.windup = Math.max(0, cpu.windup - dt);
      if (!cpu.windup) this.act(1, Math.random() < 0.5 ? "PUNCH_L" : "PUNCH_R");
    }
    if ((cpu.guard || cpu.exhausted) && (this.guardTime -= dt) <= 0) this.act(1, "IDLE");
    this.nextMove -= dt;
    if (this.nextMove > 0) return;
    const speedUp = cpu.awakened ? 0.82 : 1;
    this.nextMove = (0.95 + Math.random() * 1.0) * speedUp;
    if (Math.random() < 0.28) {
      this.guardTime = 0.85;
      this.act(1, "GUARD");
    } else {
      cpu.windup = 0.48;
    }
  }

  tick(dt) {
    const state = this.state;
    const sp = state.special;
    if (state.over) return;

    sp.clock += dt;
    sp.shake = Math.max(0, sp.shake - dt);
    if (sp.banner) {
      sp.banner.time += dt;
      if (sp.banner.time >= sp.banner.dur) sp.banner = null;
    }
    if (sp.blackFlash) {
      sp.blackFlash.time += dt;
      if (sp.blackFlash.time >= sp.blackFlash.dur) sp.blackFlash = null;
    }
    if (sp.punchAura) {
      sp.punchAura.time += dt;
      if (sp.punchAura.time >= sp.punchAura.dur) sp.punchAura = null;
    }
    sp.slashes = sp.slashes.filter((s) => (s.age += dt) < s.life);

    if (sp.hitstop > 0) {
      sp.hitstop = Math.max(0, sp.hitstop - dt);
      return;
    }

    dt = Math.min(dt, state.remaining);

    // Motion-friendly Domain Seal: holding Guard for 1.0s at 100% energy triggers Domain!
    const me = state.players[0];
    if (me.guard && me.energy >= 100 && !sp.domain && !sp.domainWarn && me.stun <= 0) {
      sp.sealHold += dt;
      if (sp.sealHold >= GUARD_SEAL_TIME) {
        this.tryDomain(0);
      }
    } else {
      sp.sealHold = Math.max(0, sp.sealHold - dt * 2.5);
    }

    if (sp.domainWarn) {
      sp.domainWarn.elapsed += dt;
      if (sp.domainWarn.elapsed >= sp.domainWarn.duration) {
        const owner = sp.domainWarn.owner;
        sp.domainWarn = null;
        this.tryDomain(owner);
      }
    }

    if (sp.domain) {
      const dom = sp.domain;
      dom.elapsed += dt;
      if (dom.who === "GOJO" && !this.purpleFired && dom.elapsed >= 2.35) {
        this.purpleFired = true;
        this.triggerHollowPurple(dom.owner);
      }
      if (dom.who === "SUKUNA") {
        this.slashAccum += dt;
        if (this.slashAccum >= 0.11) {
          this.slashAccum = 0;
          sp.slashes.push({
            x1: Math.random() * 960,
            y1: Math.random() * 540,
            angle: (Math.random() - 0.5) * Math.PI,
            len: 280 + Math.random() * 440,
            age: 0,
            life: 0.26,
          });
          this.onEvent({ type: "slash" });
        }
        this.shrineTick -= dt;
        if (this.shrineTick <= 0 && dom.elapsed < dom.duration - 0.35) {
          this.shrineTick = 0.65;
          const target = state.players[1 - dom.owner];
          const reduced = target.guard ? 0.5 : 1;
          const dmg = Math.round(4 * reduced);
          target.hp = Math.max(0, target.hp - dmg);
          target.hurt = 0.16;
          if (target.guard) drainGuard(target, 10);
          sp.shake = Math.max(sp.shake, 0.14);
          if (target.hp <= MAX_HP * 0.5) target.awakened = true;
        }
      }
      if (dom.elapsed >= dom.duration) {
        sp.domain = null;
      }
    }

    if (sp.purple) {
      sp.purple.time += dt;
      if (sp.purple.time < 1.15) {
        // Mounting tension shake as Blue and Red pull together!
        sp.shake = Math.max(sp.shake, 0.08 + (sp.purple.time / 1.15) * 0.22);
      }
      if (!sp.purple.hitApplied && sp.purple.time >= 1.15) {
        sp.purple.hitApplied = true;
        const target = state.players[1 - sp.purple.owner];
        const dmg = target.guard && sp.purple.owner === 1 ? 9 : 18;
        target.hp = Math.max(0, target.hp - dmg);
        target.hurt = 0.48;
        sp.shake = 0.68;
        if (target.hp <= MAX_HP * 0.5) target.awakened = true;
      }
      if (sp.purple.time >= sp.purple.dur) sp.purple = null;
    }

    this.opponent(dt);

    state.players.forEach((player, index) => {
      player.block = Math.max(0, player.block - dt);
      player.hurt = Math.max(0, player.hurt - dt);
      player.stun = Math.max(0, player.stun - dt);
      if (player.punch) {
        const swing = player.punch;
        const landed = advancePunch(player, dt);
        if (landed) this.hit(index);
        if (swing.next && !player.punch) {
          if (state.players[1 - index].hp > 0) this.act(index, swing.next);
        }
      } else if (player.guard) {
        drainGuard(player, dt * 6.5);
      } else if (!player.block) {
        player.stamina = Math.min(100, player.stamina + dt * 16);
      }
    });

    state.remaining = Math.max(0, state.remaining - dt);
    state.over = !state.remaining || state.players.some((p) => !p.hp);
    if (state.over) {
      sp.domain = null;
      sp.domainWarn = null;
      this.onEvent({ type: "game_over", state });
    }
  }
}

function generateBolts(count) {
  const bolts = [];
  for (let i = 0; i < count; i++) {
    const baseAngle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
    const pts = [[0, 0]];
    let r = 0;
    for (let s = 1; s <= 5; s++) {
      r += 48 + Math.random() * 52;
      const a = baseAngle + (Math.random() - 0.5) * 0.34;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    bolts.push(pts);
  }
  return bolts;
}

function pxRect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

// ============================================================================
// Portrait Renderer (cropped cleanly from full-body Gojo / Sukuna sprites)
// ============================================================================
export function drawJujutsuPortrait(canvas, who, awakened = false) {
  canvas.width = canvas.height = 120;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 120, 120);
  const grad = ctx.createLinearGradient(0, 0, 120, 120);
  if (who === "GOJO") {
    grad.addColorStop(0, awakened ? "#0e2f78" : "#112255");
    grad.addColorStop(1, "#2a1252");
  } else {
    grad.addColorStop(0, "#590b1d");
    grad.addColorStop(1, "#1e0814");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 120, 120);
  const sprite = getSprite(who, awakened);
  if (sprite) {
    ctx.imageSmoothingEnabled = false;
    // Crop tightly around head & collar (center of 960x1120 sprite: x 240..720, y 0..480).
    ctx.drawImage(sprite, 230, 0, 500, 500, 0, 0, 120, 120);
  }
}

// ============================================================================
// Shinjuku Battlefield Ring & Domain Backdrops
// ============================================================================
export function drawJujutsuRing(ctx, fallbackRing) {
  if (assets.ring) {
    ctx.drawImage(assets.ring, -8, -5, 976, 550);
  } else {
    ctx.drawImage(fallbackRing, -8, -5, 976, 550);
  }
}

export function drawJujutsuBackdrop(ctx, state, time) {
  const sp = state.special;
  if (!sp) return;
  const dom = sp.domain;

  ctx.save();
  if (!dom) {
    // Atmospheric Shinjuku battlefield embers & subtle dark vignette (preserves the user's Shinjuku ring!).
    const vig = ctx.createRadialGradient(480, 270, 220, 480, 270, 560);
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(12, 4, 24, 0.42)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, 960, 540);

    if (!reducedMotion.matches) {
      for (let i = 0; i < 24; i++) {
        const x = ((i * 89 + Math.sin(time * 1.4 + i) * 28) % 960 + 960) % 960;
        const y = 540 - ((time * (42 + (i % 5) * 14) + i * 53) % 540);
        ctx.fillStyle = i % 3 === 0 ? "rgba(77, 243, 255, 0.72)"
          : i % 3 === 1 ? "rgba(255, 51, 85, 0.72)" : "rgba(255, 146, 68, 0.65)";
        ctx.fillRect(Math.round(x), Math.round(y), 5, 5);
      }
    }
    ctx.restore();
    return;
  }

  // --- DOMAIN EXPANSION BACKDROPS ---
  if (dom.who === "GOJO") {
    const fade = Math.min(1, dom.elapsed / 0.35);
    ctx.globalAlpha = fade;
    const voidBg = ctx.createRadialGradient(480, 240, 20, 480, 240, 620);
    voidBg.addColorStop(0, "#0b1138");
    voidBg.addColorStop(0.42, "#06081d");
    voidBg.addColorStop(1, "#020208");
    ctx.fillStyle = voidBg;
    ctx.fillRect(0, 0, 960, 540);

    ctx.save();
    ctx.translate(480, 230);
    for (let i = 0; i < 56; i++) {
      const a = (Math.PI * 2 * i) / 56 + time * 0.16;
      const dist = ((time * 210 + i * 37) % 520) + 45;
      const len = 36 + (i % 5) * 24;
      ctx.strokeStyle = i % 3 === 0 ? "rgba(120, 245, 255, 0.78)"
        : i % 3 === 1 ? "rgba(255, 255, 255, 0.85)" : "rgba(186, 130, 255, 0.65)";
      ctx.lineWidth = i % 4 === 0 ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * dist, Math.sin(a) * dist);
      ctx.lineTo(Math.cos(a) * (dist + len), Math.sin(a) * (dist + len));
      ctx.stroke();
    }
    for (let r = 0; r < 3; r++) {
      const rad = 115 + r * 44 + Math.sin(time * 4 + r) * 8;
      ctx.strokeStyle = r === 0 ? "rgba(255, 255, 255, 0.9)" : "rgba(95, 232, 255, 0.55)";
      ctx.lineWidth = r === 0 ? 5 : 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    const rise = Math.min(1, dom.elapsed / 0.55);
    const sky = ctx.createLinearGradient(0, 0, 0, 540);
    sky.addColorStop(0, "#1c0208");
    sky.addColorStop(0.55, "#5c0919");
    sky.addColorStop(1, "#24040a");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 960, 540);

    const bm = ctx.createRadialGradient(480, 175, 25, 480, 175, 195);
    bm.addColorStop(0, "rgba(255, 90, 95, 0.92)");
    bm.addColorStop(0.55, "rgba(210, 20, 48, 0.65)");
    bm.addColorStop(1, "rgba(120, 5, 20, 0)");
    ctx.fillStyle = bm;
    ctx.beginPath();
    ctx.arc(480, 175, 195, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(0, (1 - rise) * 260);
    pxRect(ctx, 250, 165, 34, 340, "#8f1222");
    pxRect(ctx, 676, 165, 34, 340, "#8f1222");
    pxRect(ctx, 355, 225, 22, 260, "#4a0814");
    pxRect(ctx, 583, 225, 22, 260, "#4a0814");
    pxRect(ctx, 182, 128, 596, 26, "#170409");
    pxRect(ctx, 206, 152, 548, 22, "#b5182b");
    pxRect(ctx, 232, 106, 496, 24, "#24050e");
    pxRect(ctx, 290, 82, 380, 26, "#170409");
    pxRect(ctx, 348, 62, 264, 22, "#9c1425");
    pxRect(ctx, 162, 114, 28, 22, "#d62038");
    pxRect(ctx, 770, 114, 28, 22, "#d62038");
    pxRect(ctx, 326, 204, 308, 22, "#b5182b");
    pxRect(ctx, 456, 174, 48, 46, "#170409");
    pxRect(ctx, 466, 184, 28, 26, "#ff3b5c");
    const mist = ctx.createLinearGradient(0, 380, 0, 540);
    mist.addColorStop(0, "rgba(25, 3, 10, 0)");
    mist.addColorStop(1, "rgba(18, 2, 8, 0.9)");
    ctx.fillStyle = mist;
    ctx.fillRect(0, 380, 960, 160);
    ctx.restore();
  }
  ctx.restore();
}

// ============================================================================
// Full-Body Animated Gojo / Sukuna Opponent Renderer
// ============================================================================
function drawStrikeFist(ctx, who, side, reach) {
  // Dramatic perspective-scaling cursed fist lunging straight toward camera!
  const x = 480 + side * (112 - reach * 86);
  const y = 265 + reach * 48 - Math.sin(Math.PI * reach) * 28;
  const size = 46 + reach * 110;
  const isGojo = who === "GOJO";
  const auraCol = isGojo ? "#4df3ff" : "#ff2a4d";

  ctx.save();
  ctx.translate(x, y);
  // Cursed energy shock-aura around incoming fist.
  const grad = ctx.createRadialGradient(0, 0, size * 0.25, 0, 0, size * 1.15);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.45, auraCol);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.globalAlpha = 0.78 * reach;
  ctx.beginPath();
  ctx.arc(0, 0, size * 1.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Pixelated clenched fist + wrist wrap / Sukuna tattoo band.
  ctx.rotate(side * -0.18 * reach);
  const bw = size * 1.15;
  const bh = size * 0.98;
  pxRect(ctx, -bw / 2 - 6, -bh / 2 - 6, bw + 12, bh + 12, "#140b1f");
  if (isGojo) {
    // Dark fingerless wrap + pale knuckles + glowing cyan wrist accent.
    pxRect(ctx, -bw / 2, -bh / 2, bw, bh, "#282848");
    pxRect(ctx, -bw / 2 + 6, -bh / 2 + 4, bw - 12, bh * 0.42, "#f5d0b4");
    pxRect(ctx, -bw / 2 + 10, -bh / 2 + 4, bw - 20, bh * 0.18, "#ffe5ce");
    pxRect(ctx, -bw / 2, bh * 0.34, bw, bh * 0.16, "#4df3ff");
  } else {
    // Muscular fist with Sukuna black cursed band & crimson spark.
    pxRect(ctx, -bw / 2, -bh / 2, bw, bh, "#e8b494");
    pxRect(ctx, -bw / 2 + 6, -bh / 2 + 4, bw - 12, bh * 0.34, "#f8ceb0");
    pxRect(ctx, -bw / 2, bh * 0.24, bw, bh * 0.2, "#160a18");
    pxRect(ctx, -bw / 2, bh * 0.44, bw, bh * 0.08, "#ff2a4d");
  }
  // Knuckle dividers.
  for (const k of [-0.24, 0, 0.24]) {
    pxRect(ctx, bw * k - 3, -bh * 0.35, 6, bh * 0.24, "#140b1f");
  }
  ctx.restore();
}

export function drawJujutsuOpponent(ctx, state, time, fall, extensionFn) {
  const cpu = state.players[1];
  const sp = state.special;
  const awakened = Boolean(cpu.awakened || sp?.domain?.who === cpu.who);
  const sprite = getSprite(cpu.who, awakened);
  const bob = Math.sin(time * 5.2) * 3.5;

  const punchSide = cpu.punch ? (cpu.punch.action === "PUNCH_R" ? -1 : 1) : 0;
  const reach = punchSide ? extensionFn(cpu, -punchSide) : 0;

  ctx.save();
  ctx.translate(480, 476);

  // Ground shadow.
  ctx.fillStyle = "rgba(15, 6, 28, 0.58)";
  ctx.beginPath();
  ctx.ellipse(0, 0, 142, 16, 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle ambient cursed aura behind the opponent.
  if (cpu.hp > 0) {
    const auraCol = cpu.who === "GOJO" ? "rgba(77, 243, 255," : "rgba(255, 42, 77,";
    const intensity = cpu.windup > 0 ? 0.58 : awakened ? 0.42 : 0.24;
    const ag = ctx.createRadialGradient(0, -185, 24, 0, -185, 195);
    ag.addColorStop(0, auraCol + intensity + ")");
    ag.addColorStop(1, auraCol + "0)");
    ctx.fillStyle = ag;
    ctx.beginPath();
    ctx.arc(0, -185, 195, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!cpu.hp) ctx.rotate(fall * 1.48);

  // Dynamic pose: lunge on punch, crouch slightly on guard/windup, recoil on hurt.
  const windPull = cpu.windup > 0 ? -cpu.windup * 16 : 0;
  const guardSquash = cpu.guard ? 0.94 : 1;
  const lungeScale = 1 + reach * 0.13;
  const scaleX = (0.375 + (cpu.hurt ? 0.03 : 0)) * lungeScale;
  const scaleY = (0.375 * guardSquash + bob * 0.0022 - cpu.hurt * 0.045) * lungeScale;

  ctx.translate(cpu.hurt * 36 + windPull * 0.25, cpu.guard ? 8 : 0);
  if (reach > 0) ctx.rotate(-punchSide * 0.065 * reach);
  ctx.scale(scaleX, scaleY);

  if (sprite) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sprite, -sprite.width / 2, -sprite.height + 24);
  }

  // Radiant Six-Eyes starlight flare over Awakened Gojo's eyes!
  if (cpu.who === "GOJO" && awakened && cpu.hp > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const pulse = 0.7 + 0.3 * Math.sin(time * 10);
    for (const ex of [-50, 50]) {
      const eg = ctx.createRadialGradient(ex, -840, 4, ex, -840, 56 * pulse);
      eg.addColorStop(0, "rgba(255,255,255,0.95)");
      eg.addColorStop(0.4, "rgba(77,243,255,0.65)");
      eg.addColorStop(1, "rgba(77,243,255,0)");
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(ex, -840, 56 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Windup glint spark on shoulder!
  if (cpu.windup > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const r = 45 + Math.sin(time * 40) * 14;
    ctx.strokeStyle = cpu.who === "GOJO" ? "#8ff8ff" : "#ff5a78";
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(-r, -540);
    ctx.lineTo(r, -540);
    ctx.moveTo(0, -540 - r);
    ctx.lineTo(0, -540 + r);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Enemy cursed guard barrier in front of them!
  if (cpu.guard && cpu.hp > 0) {
    ctx.save();
    ctx.translate(480, 275);
    const isGojo = cpu.who === "GOJO";
    ctx.strokeStyle = isGojo ? "#7cf6ff" : "#ff4d6d";
    ctx.fillStyle = isGojo ? "rgba(77, 243, 255, 0.16)" : "rgba(255, 42, 77, 0.16)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 128 + Math.sin(time * 12) * 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Incoming strike fist flying toward camera during enemy punch!
  if (reach > 0.08 && !cpu.guard) {
    drawStrikeFist(ctx, cpu.who, punchSide, reach);
  }
}

// ============================================================================
// JJK Anime-Style Entrance Animation (3.25s: Curtain -> VS Split -> Rival Entry -> Clash!)
// ============================================================================
export function drawJujutsuIntro(ctx, state, introTime, fallbackRing) {
  const [me, cpu] = state.players;
  const myInfo = JUJUTSU_ROSTER[me.who];
  const cpuInfo = JUJUTSU_ROSTER[cpu.who];

  ctx.save();

  // Act 1 (0.00 - 1.15s): Curtain Sweep + High-Contrast Diagonal VS Split!
  if (introTime < 1.15) {
    drawJujutsuRing(ctx, fallbackRing);

    // Curtain descending (0.0 -> 0.28s).
    const curtainH = Math.min(1, introTime / 0.28) * 540;
    const cg = ctx.createLinearGradient(0, 0, 0, curtainH);
    cg.addColorStop(0, "#05020d");
    cg.addColorStop(0.85, "#110622");
    cg.addColorStop(1, "rgba(38, 12, 66, 0.92)");
    ctx.fillStyle = cg;
    ctx.fillRect(0, 0, 960, curtainH);

    if (introTime >= 0.22) {
      const slide = Math.min(1, (introTime - 0.22) / 0.24);
      const ease = 1 - (1 - slide) ** 3;

      // Top-left diagonal panel (Gojo cyan/indigo).
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(660, 0);
      ctx.lineTo(300, 540);
      ctx.lineTo(0, 540);
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = "#0a1c47";
      ctx.fillRect(0, 0, 960, 540);
      const gojoSp = getSprite("GOJO", true);
      if (gojoSp) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(gojoSp, 160, 0, 640, 640, -180 + ease * 210, 18, 430, 430);
      }
      ctx.fillStyle = "#4df3ff";
      ctx.font = "900 italic 30px system-ui";
      ctx.fillText("現代最強 · 五條悟", 28, 502);
      ctx.restore();

      // Bottom-right diagonal panel (Sukuna crimson/black).
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(660, 0);
      ctx.lineTo(960, 0);
      ctx.lineTo(960, 540);
      ctx.lineTo(300, 540);
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = "#450817";
      ctx.fillRect(0, 0, 960, 540);
      const sukunaSp = getSprite("SUKUNA", false);
      if (sukunaSp) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sukunaSp, 160, 0, 640, 640, 740 - ease * 210, 68, 430, 430);
      }
      ctx.fillStyle = "#ff5474";
      ctx.font = "900 italic 30px system-ui";
      ctx.textAlign = "right";
      ctx.fillText("詛咒之王 · 兩面宿儺", 932, 56);
      ctx.restore();

      // Glowing diagonal energy divider slash.
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(660, 0);
      ctx.lineTo(300, 540);
      ctx.stroke();

      // Iconic JJK black-box chapter card in center!
      ctx.fillStyle = "rgba(8, 3, 16, 0.92)";
      ctx.fillRect(215, 195, 530, 150);
      ctx.strokeStyle = "#fff2c6";
      ctx.lineWidth = 3;
      ctx.strokeRect(215, 195, 530, 150);
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffda57";
      ctx.font = "900 20px monospace";
      ctx.fillText("十二月二十四日 · 新宿決戰", 480, 236);
      ctx.fillStyle = "#ffffff";
      ctx.font = "1000 italic 54px system-ui";
      ctx.fillText("最強  VS  最強", 480, 304);
      ctx.fillStyle = myInfo.color;
      ctx.font = "800 16px system-ui";
      ctx.fillText(`你扮演：${myInfo.name}（${myInfo.title}）`, 480, 334);
    }
    ctx.restore();
    return;
  }

  // Act 2 (1.15 - 2.55s) & Act 3 (2.55 - 3.25s): Shinjuku Ring + Opponent Dramatic Entry!
  const act2 = introTime - 1.15;
  const landingShake = cpu.who === "SUKUNA" && act2 >= 0.35 && act2 < 0.72
    ? (0.72 - act2) * 38 : act2 >= 1.4 && act2 < 1.65 ? (1.65 - act2) * 24 : 0;
  if (landingShake > 0) {
    ctx.translate(Math.sin(introTime * 95) * landingShake, Math.cos(introTime * 80) * landingShake * 0.7);
  }

  drawJujutsuRing(ctx, fallbackRing);
  drawJujutsuBackdrop(ctx, state, introTime);

  const sprite = getSprite(cpu.who, false);

  if (cpu.who === "SUKUNA") {
    // Sukuna Entry: Twin crimson slashes carve the smoke -> heavy slam landing!
    if (act2 < 0.45) {
      const p = act2 / 0.45;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const [x1, y1, x2, y2] of [[120, 90, 840, 440], [840, 110, 120, 420]]) {
        ctx.strokeStyle = "#ff1e45";
        ctx.lineWidth = 18 * (1 - p) + 4;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 + (x2 - x1) * Math.min(1, p * 1.4), y1 + (y2 - y1) * Math.min(1, p * 1.4));
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 5 * (1 - p) + 1;
        ctx.stroke();
      }
      ctx.restore();
    }
    const dropProg = Math.min(1, Math.max(0, (act2 - 0.1) / 0.28));
    const dropY = -360 * (1 - dropProg * dropProg);
    ctx.save();
    ctx.translate(480, 476 + dropY);
    ctx.fillStyle = "rgba(15, 6, 28, 0.58)";
    ctx.beginPath();
    ctx.ellipse(0, -dropY, 142 * dropProg, 16 * dropProg, 0, 0, Math.PI * 2);
    ctx.fill();
    if (sprite) {
      ctx.imageSmoothingEnabled = false;
      ctx.scale(0.375, 0.375);
      ctx.drawImage(sprite, -sprite.width / 2, -sprite.height + 24);
    }
    ctx.restore();

    // Crimson shockwave ring on landing!
    if (act2 >= 0.35 && act2 < 0.95) {
      const sp = (act2 - 0.35) / 0.6;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 42, 77, ${1 - sp})`;
      ctx.lineWidth = 10 * (1 - sp);
      ctx.beginPath();
      ctx.ellipse(480, 468, 80 + sp * 340, 22 + sp * 65, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  } else {
    // Gojo Entry: Limitless blue spatial warp afterimages converging!
    const warpProg = Math.min(1, act2 / 0.48);
    ctx.save();
    for (const ghost of [0.22, 0.11]) {
      const gProg = Math.max(0, warpProg - ghost);
      if (gProg > 0 && warpProg < 0.95) {
        ctx.save();
        ctx.globalAlpha = 0.35 * (1 - warpProg);
        ctx.translate(480 + (1 - gProg) * 180 * (ghost === 0.22 ? -1 : 1), 476);
        ctx.scale(0.375, 0.375);
        ctx.filter = "hue-rotate(-10deg) brightness(1.8) saturate(2)";
        if (sprite) ctx.drawImage(sprite, -sprite.width / 2, -sprite.height + 24);
        ctx.restore();
      }
    }
    ctx.translate(480, 476);
    ctx.fillStyle = "rgba(15, 6, 28, 0.58)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 142 * warpProg, 16 * warpProg, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = Math.min(1, warpProg * 1.4);
    if (sprite) {
      ctx.imageSmoothingEnabled = false;
      ctx.scale(0.375, 0.375);
      ctx.drawImage(sprite, -sprite.width / 2, -sprite.height + 24);
    }
    ctx.restore();

    if (act2 < 0.85) {
      const rp = act2 / 0.85;
      ctx.save();
      ctx.strokeStyle = `rgba(77, 243, 255, ${1 - rp})`;
      ctx.lineWidth = 8 * (1 - rp);
      ctx.beginPath();
      ctx.arc(480, 270, 40 + rp * 260, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Opponent iconic intro quote strip (Act 2: 0.35s - 1.40s).
  if (act2 >= 0.35 && act2 < 1.42) {
    ctx.fillStyle = "rgba(8, 3, 16, 0.9)";
    ctx.fillRect(110, 404, 740, 74);
    ctx.strokeStyle = cpuInfo.color;
    ctx.lineWidth = 3;
    ctx.strokeRect(110, 404, 740, 74);
    ctx.textAlign = "center";
    ctx.fillStyle = cpuInfo.color;
    ctx.font = "900 16px system-ui";
    ctx.fillText(`${cpuInfo.name} · ${cpuInfo.title}`, 480, 429);
    ctx.fillStyle = "#fff6de";
    ctx.font = "1000 italic 26px system-ui";
    ctx.fillText(cpuInfo.introQuote, 480, 463);
  }

  // Act 3 (2.55 - 3.25s, i.e. act2 >= 1.40): Clash Flash + "決戰開始！"
  if (act2 >= 1.4) {
    const p3 = (act2 - 1.4) / 0.7;
    if (p3 < 0.22) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.22 - p3) * 2.2})`;
      ctx.fillRect(0, 0, 960, 540);
    }
    const scale = 1 + Math.max(0, 1 - p3 * 4) * 1.1;
    ctx.save();
    ctx.translate(480, 260);
    ctx.scale(scale, scale);
    ctx.fillStyle = "rgba(10, 3, 20, 0.88)";
    ctx.fillRect(-290, -56, 580, 112);
    ctx.strokeStyle = "#ffda57";
    ctx.lineWidth = 4;
    ctx.strokeRect(-290, -56, 580, 112);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffda57";
    ctx.font = "1000 italic 56px system-ui";
    ctx.fillText("決 戰 開 始 ！", 0, 20);
    ctx.restore();
  }

  ctx.restore();
}

export function getJujutsuGloveFilter(who) {
  return who === "GOJO"
    ? "hue-rotate(-14deg) saturate(1.45) brightness(1.12)"
    : "hue-rotate(155deg) saturate(1.7) brightness(0.95)";
}

export function drawJujutsuOverlay(ctx, state, time) {
  const sp = state.special;
  if (!sp) return;
  const [me, cpu] = state.players;

  ctx.save();

  // 1. Player cursed glove sparks.
  if (!reducedMotion.matches) {
    const col = me.who === "GOJO" ? "#4df3ff" : "#ff3355";
    ctx.fillStyle = col;
    for (let i = 0; i < 8; i++) {
      const side = i < 4 ? -1 : 1;
      const gx = 480 + side * (me.guard ? 130 : 300) + Math.sin(time * 9 + i * 2.1) * 58;
      const gy = (me.guard ? 290 : 420) - ((time * 110 + i * 43) % 105);
      ctx.globalAlpha = 0.72;
      ctx.fillRect(Math.round(gx), Math.round(gy), 6, 6);
    }
    ctx.globalAlpha = 1;
  }

  // Simple Domain blue guard shield when defending enemy Domain or warning!
  if (me.guard && (sp.domain?.owner === 1 || sp.domainWarn?.owner === 1)) {
    ctx.save();
    ctx.translate(480, 295);
    const pulse = 1 + Math.sin(time * 14) * 0.04;
    ctx.strokeStyle = "#7cf6ff";
    ctx.fillStyle = "rgba(77, 243, 255, 0.16)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, 175 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 148 * pulse, time * 2, time * 2 + Math.PI * 1.4);
    ctx.stroke();
    ctx.font = "900 22px system-ui";
    ctx.textAlign = "center";
    ctx.fillStyle = "#bafaff";
    ctx.fillText("簡易領域 · 傷害減半", 0, -186);
    ctx.restore();
  }

  // Motion-friendly Domain Seal progress ring when holding Guard at 100% energy!
  if (sp.sealHold > 0.05) {
    const prog = Math.min(1, sp.sealHold / GUARD_SEAL_TIME);
    const col = JUJUTSU_ROSTER[me.who].color;
    ctx.save();
    ctx.translate(480, 270);
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, 74, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, 74, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
    ctx.stroke();
    ctx.font = "900 22px system-ui";
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.fillText("領域結印中…", 0, 8);
    ctx.restore();
  }

  // 2. Stunned opponent info-overload fragments (Infinite Void).
  if (cpu.stun > 0 && !reducedMotion.matches) {
    ctx.save();
    ctx.translate(480, 130);
    for (let i = 0; i < 10; i++) {
      const a = time * 4.5 + (i * Math.PI * 2) / 10;
      const rx = Math.cos(a) * 115;
      const ry = Math.sin(a) * 32;
      ctx.fillStyle = i % 2 ? "#ffffff" : "#6ff3ff";
      ctx.fillRect(rx - 5, ry - 5, 10, 10);
    }
    ctx.restore();
  }

  // 3. Gojo Lapse Blue / Reversal Red punch orb aura during Infinite Void!
  if (sp.punchAura) {
    const p = sp.punchAura;
    const tNorm = p.time / p.dur;
    const isBlue = p.side === "blue";
    const ox = 480 + (isBlue ? -1 : 1) * (120 * (1 - tNorm));
    const oy = 250 - tNorm * 55;
    const rad = 28 + Math.sin(tNorm * Math.PI) * 58;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const g = ctx.createRadialGradient(ox, oy, 4, ox, oy, rad);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.45, isBlue ? "#36d8ff" : "#ff3658");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ox, oy, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 4. Sukuna Dismantle & Cleave fullscreen slash lines!
  if (sp.slashes.length > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const s of sp.slashes) {
      const alpha = 1 - s.age / s.life;
      const dx = Math.cos(s.angle) * s.len * 0.5;
      const dy = Math.sin(s.angle) * s.len * 0.5;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = "#ff1c42";
      ctx.lineWidth = 10 * alpha + 2;
      ctx.beginPath();
      ctx.moveTo(s.x1 - dx, s.y1 - dy);
      ctx.lineTo(s.x1 + dx, s.y1 + dy);
      ctx.stroke();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 3 * alpha + 1;
      ctx.beginPath();
      ctx.moveTo(s.x1 - dx, s.y1 - dy);
      ctx.lineTo(s.x1 + dx, s.y1 + dy);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. HOLLOW PURPLE (虛式 · 茈) — MASSIVE Blue (蒼) + Red (赫) merge -> Fullscreen Violet Cataclysm!
  if (sp.purple) {
    const p = sp.purple;
    const cy = 235;
    ctx.save();

    if (p.time < 0.85) {
      // Phase 1: Giant Blue (left) & Giant Red (right) pulling fiercely toward center!
      const prog = p.time / 0.85;
      const ease = prog * prog * (3 - 2 * prog);
      const dist = 345 * (1 - ease * 0.82); // 345 -> ~62 (overlapping right before singularity!)
      const r = 118 + prog * 58; // MASSIVE 118px -> 176px radius orbs!
      const bx = 480 - dist;
      const rx = 480 + dist;

      // Subtle arena darkening to make Blue & Red pop violently.
      ctx.fillStyle = `rgba(6, 2, 16, ${0.28 + prog * 0.34})`;
      ctx.fillRect(0, 0, 960, 540);

      ctx.globalCompositeOperation = "lighter";

      // Giant Lapse Blue (蒼) orb + spinning gravity rings.
      const gb = ctx.createRadialGradient(bx, cy, 14, bx, cy, r);
      gb.addColorStop(0, "#ffffff");
      gb.addColorStop(0.28, "#8ff8ff");
      gb.addColorStop(0.58, "#18a8ff");
      gb.addColorStop(0.85, "rgba(20, 80, 255, 0.55)");
      gb.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gb;
      ctx.beginPath();
      ctx.arc(bx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(155, 248, 255, 0.85)";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(bx, cy, r * 0.72, time * 7, time * 7 + Math.PI * 1.35);
      ctx.stroke();

      // Giant Reversal Red (赫) orb + pulsing repulsion rings.
      const gr = ctx.createRadialGradient(rx, cy, 14, rx, cy, r);
      gr.addColorStop(0, "#ffffff");
      gr.addColorStop(0.28, "#ff99ac");
      gr.addColorStop(0.58, "#ff1c45");
      gr.addColorStop(0.85, "rgba(210, 12, 55, 0.55)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(rx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 160, 180, 0.85)";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(rx, cy, r * 0.72, -time * 7, -time * 7 + Math.PI * 1.35);
      ctx.stroke();

      // Violent violet lightning arcs bridging Blue and Red!
      for (let arc = 0; arc < 5; arc++) {
        ctx.strokeStyle = arc % 2 ? "#ffffff" : "#d875ff";
        ctx.lineWidth = arc % 2 ? 3 : 6;
        ctx.beginPath();
        ctx.moveTo(bx, cy);
        const steps = 6;
        for (let s = 1; s < steps; s++) {
          const fx = bx + ((rx - bx) * s) / steps;
          const fy = cy + Math.sin(time * 55 + arc * 2.7 + s * 1.9) * (24 + prog * 42);
          ctx.lineTo(fx, fy);
        }
        ctx.lineTo(rx, cy);
        ctx.stroke();
      }

      // Orbiting pixel sparks being pulled into Blue & bursting off Red.
      for (let i = 0; i < 16; i++) {
        const a = time * 6 + (i * Math.PI * 2) / 16;
        const radB = (1 - ((time * 1.8 + i * 0.13) % 1)) * r * 1.25;
        ctx.fillStyle = "#9ef9ff";
        ctx.fillRect(bx + Math.cos(a) * radB - 4, cy + Math.sin(a) * radB - 4, 8, 8);
        const radR = ((time * 1.8 + i * 0.13) % 1) * r * 1.25;
        ctx.fillStyle = "#ff859d";
        ctx.fillRect(rx + Math.cos(-a) * radR - 4, cy + Math.sin(-a) * radR - 4, 8, 8);
      }

      // Bold glowing Kanji labels: 蒼 (left) & 赫 (right)!
      ctx.globalCompositeOperation = "source-over";
      ctx.textAlign = "center";
      ctx.font = "1000 italic 48px system-ui";
      ctx.fillStyle = "#08142e";
      ctx.fillText("蒼", bx + 3, cy + 19);
      ctx.fillStyle = "#d9fcff";
      ctx.fillText("蒼", bx, cy + 16);
      ctx.fillStyle = "#2b0510";
      ctx.fillText("赫", rx + 3, cy + 19);
      ctx.fillStyle = "#ffe0e7";
      ctx.fillText("赫", rx, cy + 16);
    } else if (p.time < 1.15) {
      // Phase 2: Colossal Singularity Fusion (Blue + Red violently compressing into Purple!).
      const prog = (p.time - 0.85) / 0.3;
      const r = 185 + Math.sin(prog * Math.PI) * 55;
      ctx.fillStyle = "rgba(10, 2, 24, 0.72)";
      ctx.fillRect(0, 0, 960, 540);
      ctx.globalCompositeOperation = "lighter";

      // Converging speed rays into the purple singularity.
      for (let i = 0; i < 36; i++) {
        const a = (Math.PI * 2 * i) / 36 + time * 3;
        ctx.strokeStyle = i % 3 === 0 ? "#4df3ff" : i % 3 === 1 ? "#ff3355" : "#d875ff";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(480 + Math.cos(a) * (460 - prog * 180), cy + Math.sin(a) * (320 - prog * 120));
        ctx.lineTo(480 + Math.cos(a) * r * 0.75, cy + Math.sin(a) * r * 0.75);
        ctx.stroke();
      }

      // Giant swirling Blue + Red + Purple merged core!
      const gm = ctx.createRadialGradient(480, cy, 18, 480, cy, r);
      gm.addColorStop(0, "#ffffff");
      gm.addColorStop(0.32, "#f0b8ff");
      gm.addColorStop(0.62, "#a838ff");
      gm.addColorStop(0.88, "rgba(110, 16, 220, 0.65)");
      gm.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gm;
      ctx.beginPath();
      ctx.arc(480, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Residual blue & red crescent rims orbiting the fusion core.
      ctx.strokeStyle = "#4df3ff";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(480, cy, r * 0.85, time * 12, time * 12 + Math.PI * 0.85);
      ctx.stroke();
      ctx.strokeStyle = "#ff2a55";
      ctx.beginPath();
      ctx.arc(480, cy, r * 0.85, time * 12 + Math.PI, time * 12 + Math.PI * 1.85);
      ctx.stroke();
    } else {
      // Phase 3: FULLSCREEN HOLLOW PURPLE CATACLYSM BLAST!
      const prog = (p.time - 1.15) / (p.dur - 1.15);
      const alpha = Math.max(0, 1 - prog * prog);

      if (prog < 0.16) {
        ctx.fillStyle = `rgba(240, 200, 255, ${(0.16 - prog) * 3.8})`;
        ctx.fillRect(0, 0, 960, 540);
      }

      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      const rad = 160 + prog * 460;
      const gp = ctx.createRadialGradient(480, cy, 28, 480, cy, rad);
      gp.addColorStop(0, "#ffffff");
      gp.addColorStop(0.3, "#ecc2ff");
      gp.addColorStop(0.62, "#a028ff");
      gp.addColorStop(0.86, "rgba(110, 12, 235, 0.65)");
      gp.addColorStop(1, "rgba(60, 0, 140, 0)");
      ctx.fillStyle = gp;
      ctx.beginPath();
      ctx.arc(480, cy, rad, 0, Math.PI * 2);
      ctx.fill();

      // Triple expanding shockwave rings!
      for (let ringIdx = 0; ringIdx < 3; ringIdx++) {
        ctx.strokeStyle = ringIdx === 0 ? "#ffffff" : ringIdx === 1 ? "#e6a8ff" : "#9d3bff";
        ctx.lineWidth = (14 - ringIdx * 3) * alpha;
        ctx.beginPath();
        ctx.arc(480, cy, 90 + prog * (420 + ringIdx * 130), 0, Math.PI * 2);
        ctx.stroke();
      }
      // 40 violent violet & white pixel debris shards flying outward!
      for (let i = 0; i < 40; i++) {
        const a = (Math.PI * 2 * i) / 40 + prog * 0.9;
        const d = 80 + prog * (340 + (i % 4) * 90);
        ctx.fillStyle = i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#df96ff" : "#9c30ff";
        ctx.fillRect(480 + Math.cos(a) * d - 6, cy + Math.sin(a) * d - 6, 12, 12);
      }
    }
    ctx.restore();
  }

  // 6. BLACK FLASH (黑閃) — inverted crimson flash + 16 black-core crimson lightning bolts!
  if (sp.blackFlash) {
    const bf = sp.blackFlash;
    const prog = bf.time / bf.dur;
    const alpha = Math.max(0, 1 - prog);
    const cy = bf.attacker === 0 ? 215 : 290;

    if (bf.time < 0.08) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
      ctx.fillRect(0, 0, 960, 540);
    } else if (bf.time < 0.16) {
      ctx.fillStyle = "rgba(255, 18, 52, 0.32)";
      ctx.fillRect(0, 0, 960, 540);
    }

    ctx.save();
    ctx.translate(480, cy);
    ctx.globalAlpha = alpha;
    ctx.lineCap = "round";
    ctx.lineJoin = "miter";
    for (const pts of bf.bolts) {
      ctx.strokeStyle = "#ff1e45";
      ctx.lineWidth = 11 * alpha + 3;
      ctx.beginPath();
      pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.stroke();
      ctx.strokeStyle = "#08030a";
      ctx.lineWidth = 5 * alpha + 1.5;
      ctx.beginPath();
      pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.stroke();
    }
    ctx.strokeStyle = "#ff2e55";
    ctx.lineWidth = 8 * alpha;
    ctx.beginPath();
    ctx.arc(0, 0, 35 + prog * 230, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#050208";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(0, 46 * (1 - prog * 1.4)), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 7. Enemy Domain Warning Red Alert Frame (below opponent's face).
  if (sp.domainWarn) {
    const blink = Math.sin(time * 28) > -0.2;
    if (blink) {
      ctx.strokeStyle = "#ff2448";
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, 946, 526);
    }
    ctx.fillStyle = "rgba(25, 4, 14, 0.9)";
    ctx.fillRect(150, 398, 660, 54);
    ctx.strokeStyle = "#ff3355";
    ctx.lineWidth = 3;
    ctx.strokeRect(150, 398, 660, 54);
    ctx.font = "900 23px system-ui";
    ctx.textAlign = "center";
    ctx.fillStyle = blink ? "#ffea70" : "#ff758c";
    const rivalName = JUJUTSU_ROSTER[sp.domainWarn.who].name;
    ctx.fillText(`⚠️ ${rivalName} 正在展開領域！舉雙手格擋減傷！`, 480, 433);
  }

  // 8. Dramatic Domain / Black Flash Banner!
  if (sp.banner) {
    const b = sp.banner;
    const pop = Math.min(1, b.time / 0.14);
    const fadeOut = b.time > b.dur - 0.25 ? Math.max(0, (b.dur - b.time) / 0.25) : 1;
    const scale = 1 + (1 - pop) * 0.9;
    ctx.save();
    ctx.translate(480, 260);
    ctx.scale(scale, scale);
    ctx.globalAlpha = fadeOut;
    ctx.fillStyle = "rgba(8, 4, 18, 0.84)";
    ctx.fillRect(-350, -56, 700, 112);
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 4;
    ctx.strokeRect(-350, -56, 700, 112);
    ctx.textAlign = "center";
    ctx.font = "1000 italic 44px system-ui";
    ctx.fillStyle = "#10061a";
    ctx.fillText(b.text, 3, 12);
    ctx.fillStyle = b.color;
    ctx.fillText(b.text, 0, 9);
    ctx.font = "900 18px monospace";
    ctx.fillStyle = "#fff4d9";
    ctx.fillText(b.sub, 0, 40);
    ctx.restore();
  }

  ctx.restore();
}
