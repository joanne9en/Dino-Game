import { IMPACT, PUNCH_DURATION } from "./match.js";

const [ring, boxer, gloves] = await Promise.all(
  ["ring", "jim", "gloves"].map(async (name) => {
    const image = new Image();
    image.src = new URL(name + ".png", import.meta.url);
    await image.decode();
    return image;
  }),
);

export const createFace = () => {
  const face = document.createElement("canvas");
  face.width = face.height = 32;
  return face;
};

export function expression(canvas, style = 0) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 32, 32);
  ctx.fillStyle = "#190f2a";
  for (const x of [5, 21]) {
    ctx.fillRect(x, 10, 5, 7);
    for (let i = 0; i < 4; i++)
      ctx.fillRect(x - 2 + i * 2, 4 + (x === 5 ? i : 3 - i), 3, 2);
  }
  if (style === 1) {
    ctx.fillRect(0, 8, 32, 3);
    ctx.fillRect(1, 9, 13, 9);
    ctx.fillRect(18, 9, 13, 9);
  }
  ctx.fillRect(10, 22, 12, style === 2 ? 2 : 5);
  if (style === 3) ctx.fillRect(19, 8, 10, 11);
  ctx.fillStyle = "#fff8dc";
  for (const x of [6, 22]) ctx.fillRect(x, 11, 2, 2);
  if (style !== 2) ctx.fillRect(11, 22, 10, 2);
}

const uniforms = { KAI: 105, LEO: -95, NOVA: 168, REX: -115, YUKI: 76, ZED: 42 };
const heads = new Map();
await Promise.all(["NOVA", "REX", "YUKI", "ZED"].map(async name => {
  const head = new Image();
  head.src = new URL(name + ".svg", import.meta.url);
  await head.decode();
  heads.set(name, head);
}));

// Precompose the outfit once so the game never filters a full sprite per frame.
const outfits = new Map([["JIM", boxer]]);
function outfit(name) {
  if (outfits.has(name)) return outfits.get(name);
  const image = document.createElement("canvas");
  image.width = boxer.width;
  image.height = boxer.height;
  const ctx = image.getContext("2d");
  ctx.drawImage(boxer, 0, 0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(425, 528, 350, 230);
  ctx.rect(290, 760, 610, 94);
  ctx.clip();
  ctx.filter = "hue-rotate(" + uniforms[name] + "deg)";
  ctx.drawImage(boxer, 0, 0);
  ctx.restore();
  if (heads.has(name)) {
    ctx.clearRect(390, 0, 420, 410);
    ctx.drawImage(heads.get(name), 333, 4, 534, 434);
  } else {
    ctx.fillStyle = name === "KAI" ? "#235cff" : "#ff9c29";
    ctx.fillRect(451, 123, 296, 40);
    ctx.fillStyle = "#fff1be";
    ctx.fillRect(570, 129, 60, 26);
  }
  outfits.set(name, image);
  return image;
}

function body(ctx, face, name) {
  ctx.save();
  ctx.drawImage(outfit(name), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(face, 494, 170, 212, 212);
  ctx.restore();
}

// Keep the shoulders and tank top on the torso. The arms in jim.png are
// drawn separately around the shoulder and elbow pivots below.
const torso = new Path2D("M0 0 H1200 V360 H811 V493 L765 575 L800 644 V685 H1200 V1320 H0 V685 H400 V644 L435 575 L389 493 V360 H0 Z");
const upperArm = new Path2D("M748 413 H851 L881 505 L866 553 L934 617 L902 664 L805 632 L786 570 L749 546 Z");
const lowerArm = new Path2D("M882 363 H1010 V680 H873 L845 641 L865 586 L864 545 L882 510 Z");

// Stretch the sprite's own upper arm and forearm between the shoulder, the
// elbow and the wrist so a moving arm keeps the same muscles and outline.
function spriteArm(ctx, side, elbowX, elbowY, wristX, wristY, thick = 1, forearm = true) {
  ctx.save();
  ctx.translate(600, 0);
  ctx.scale(side, 1);
  ctx.translate(-600, 0);
  // Nearest-neighbour sampling leaves jagged spikes once the arm is rotated far.
  ctx.imageSmoothingEnabled = !forearm;
  ctx.imageSmoothingQuality = "high";

  // Map the upper arm's original shoulder-to-elbow vector to the moving elbow.
  ctx.save();
  ctx.translate(791, 486);
  ctx.rotate(Math.atan2(elbowY - 486, elbowX - 791));
  ctx.scale(Math.hypot(elbowX - 791, elbowY - 486) / Math.hypot(134, 115), thick);
  ctx.rotate(-Math.atan2(115, 134));
  ctx.translate(-791, -486);
  ctx.clip(upperArm);
  ctx.drawImage(boxer, 0, 0);
  ctx.restore();
  if (!forearm) {
    ctx.restore();
    return;
  }

  ctx.translate(elbowX, elbowY);
  ctx.rotate(Math.atan2(wristX - elbowX, elbowY - wristY));
  ctx.scale(thick, Math.hypot(wristX - elbowX, elbowY - wristY) / Math.hypot(15, 171));
  ctx.rotate(-Math.atan2(15, 171));
  ctx.translate(-925, -601);
  ctx.clip(lowerArm);
  ctx.drawImage(boxer, 0, 0);
  ctx.restore();
}

function opponentArm(ctx, side, distance, y, reach, guard) {
  const elbowX = 925 - (guard ? 74 : reach * 65);
  const elbowY = 601 + (y - 330) * 0.5 - reach * 85;
  const wristX = 600 + distance + 15 + reach * 84;
  const wristY = y + 100 + reach * 68;
  spriteArm(ctx, side, elbowX, elbowY, wristX, wristY, 1 + reach * 0.35);
}

// A punch is drawn as a real limb: shoulder -> elbow -> wrist, with the glove
// aligned to the forearm. Parts nearer the camera are drawn thicker.
const PUNCH_TARGET = [535, 930];

// A forearm that is stretched far from its resting pose is drawn as a clean
// tapered tube in the sprite's skin colours instead of stretching its pixels.
const SKIN = ["#f68239", "#ca5e25", "#903b1a"];

function tube(ctx, a, b, wa, wb) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const length = Math.hypot(dx, dy) || 1;
  let nx = -dy / length, ny = dx / length;
  if (ny > 0) { nx = -nx; ny = -ny; } // the lit edge faces up
  const edge = (p, w, k) => [p[0] + nx * w * k, p[1] + ny * w * k];
  const shape = () => {
    ctx.beginPath();
    ctx.moveTo(...edge(a, wa, 0.5));
    ctx.lineTo(...edge(b, wb, 0.5));
    ctx.lineTo(...edge(b, wb, -0.5));
    ctx.lineTo(...edge(a, wa, -0.5));
    ctx.closePath();
  };
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const w = (wa + wb) / 2;
  const shade = ctx.createLinearGradient(...edge(mid, w, 0.5), ...edge(mid, w, -0.5));
  for (const [stop, color] of [[0, 0], [0.3, 0], [0.3, 1], [0.66, 1], [0.66, 2], [1, 2]])
    shade.addColorStop(stop, SKIN[color]);
  ctx.save();
  shape();
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.lineWidth = 9;
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#0f0411";
  ctx.stroke();
  ctx.restore();
}

// Where the shoulder, elbow, wrist and glove sit for one arm. side is -1 or 1.
function armPose(side, reach, y, size) {
  const x = (local) => 600 + side * (local - 600);
  const shoulder = [x(791), 486];
  const [tx, ty] = PUNCH_TARGET;
  const lift = -70 * Math.sin(Math.PI * reach);
  const fist = [
    x(925 + (tx - 925) * reach),
    y + (ty - y) * reach + lift,
  ];
  const aim = [x(tx) - shoulder[0], ty - shoulder[1]];
  const aimAngle = Math.atan2(-side * aim[0], -aim[1]);
  const angle = 0.15 + (aimAngle - 0.15) * reach;
  const up = [-side * Math.sin(angle), -Math.cos(angle)];
  const wrist = [fist[0] - up[0] * 0.6 * size, fist[1] - up[1] * 0.6 * size];
  const rest = [x(925), 601];
  const bent = [
    (shoulder[0] + wrist[0]) / 2 + side * 30,
    (shoulder[1] + wrist[1]) / 2 + 50,
  ];
  const elbow = [
    rest[0] + (bent[0] - rest[0]) * reach,
    rest[1] + (bent[1] - rest[1]) * reach,
  ];
  return { shoulder, elbow, wrist, fist, angle };
}

function cap(ctx, p, width) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(p[0], p[1], width / 2, 0, Math.PI * 2);
  ctx.fillStyle = SKIN[1];
  ctx.fill();
  ctx.lineWidth = 9;
  ctx.strokeStyle = "#0f0411";
  ctx.stroke();
  ctx.restore();
}

function strikeArm(ctx, side, reach, y, size) {
  const pose = armPose(side, reach, y, size);
  const near = 1 + reach * 0.4;
  // Parts closer to the camera are thicker, so the arm reads as coming forward.
  tube(ctx, pose.shoulder, pose.elbow, 118 * near, 124 * near);
  cap(ctx, pose.shoulder, 118 * near);
  cap(ctx, pose.elbow, 112 * near);
  tube(ctx, pose.elbow, pose.wrist, 116 * near, size * 0.5);
  glove(ctx, side, pose.fist[0], pose.fist[1], size, false, reach, pose.angle);
}

export function portrait(canvas, face, name, preview = false) {
  canvas.width = preview ? 240 : 120;
  canvas.height = preview ? 225 : 120;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, 0);
  ctx.scale(preview ? 0.34 : 0.28, preview ? 0.34 : 0.28);
  ctx.translate(-600, 0);
  body(ctx, face, name);
  if (preview)
    for (const side of [-1, 1])
      glove(ctx, side, 600 + side * 320, 327, 260, false);
}

// The blue sprite ends just below the wrist wrap. Draw the forearm in
// the glove's local frame so rotation and foreshortening share one pivot.
function forearm(ctx, width) {
  ctx.save();
  ctx.scale(width, width);
  ctx.beginPath();
  ctx.moveTo(-0.34, 0.81);
  ctx.lineTo(0.1, 0.81);
  ctx.lineTo(0.22, 1.32);
  ctx.lineTo(0.29, 2.8);
  ctx.lineTo(-0.64, 2.8);
  ctx.lineTo(-0.49, 1.35);
  ctx.closePath();
  ctx.fillStyle = "#ff9950";
  ctx.fill();
  ctx.strokeStyle = "#200e2b";
  ctx.lineWidth = 0.042;
  ctx.stroke();
  ctx.clip();
  ctx.fillStyle = "#c85a30";
  ctx.beginPath();
  ctx.moveTo(-0.42, 0.85);
  ctx.lineTo(-0.23, 0.85);
  ctx.lineTo(-0.37, 1.44);
  ctx.lineTo(-0.37, 2.8);
  ctx.lineTo(-0.75, 2.8);
  ctx.fill();
  ctx.fillStyle = "#ffbe71";
  ctx.beginPath();
  ctx.moveTo(0.04, 0.96);
  ctx.lineTo(0.13, 1.28);
  ctx.lineTo(0.12, 1.86);
  ctx.lineTo(0.04, 1.49);
  ctx.fill();
  ctx.restore();
}

function glove(ctx, side, x, y, width, blue, reach = 0, angle = 0.15 + reach * (blue ? 0.42 : 0.32)) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(-side, 1);
  ctx.rotate(angle);
  if (blue) forearm(ctx, width);
  if (blue)
    ctx.drawImage(
      gloves,
      150,
      10,
      625,
      872,
      -width / 2,
      -width * 0.48,
      width,
      width * 1.4,
    );
  else
    ctx.drawImage(
      gloves,
      1005,
      82,
      650,
      775,
      -width / 2,
      -width * 0.48,
      width,
      width * 1.19,
    );
  ctx.restore();
}

function extension(player, side) {
  const action = side < 0 ? "PUNCH_L" : "PUNCH_R";
  if (player.punch?.action !== action) return 0;
  const t = player.punch.elapsed;
  if (t <= IMPACT) return Math.sin((Math.PI / 2) * (t / IMPACT));
  return Math.cos((Math.PI / 2) * ((t - IMPACT) / (PUNCH_DURATION - IMPACT)));
}

export function draw(ctx, state, face, time, home, fall, rival = "JIM") {
  const [me, cpu] = state.players;
  const bob = Math.sin(time * 5) * 3;
  ctx.save();
  if (me.hurt) ctx.translate(Math.sin(time * 85) * me.hurt * 24, me.hurt * 18);
  if (!me.hp) {
    ctx.translate(480, 270);
    ctx.rotate(fall * 0.24);
    ctx.scale(1.3, 1.3);
    ctx.translate(-480, -270);
  }
  ctx.drawImage(ring, -8, -5, 976, 550);
  ctx.save();
  ctx.translate(home ? 663 : 480, 475);
  ctx.fillStyle = "#29123d90";
  ctx.beginPath();
  ctx.ellipse(0, 0, 161, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  if (!cpu.hp) ctx.rotate(fall * 1.53);
  ctx.scale(0.3, 0.3 + bob * 0.002 - cpu.hurt * 0.1);
  ctx.translate(-600 + cpu.hurt * 160, -1312);
  // Lean into the punch: lunge toward the camera and turn the shoulders.
  const punchSide = cpu.punch ? (cpu.punch.action === "PUNCH_R" ? -1 : 1) : 0;
  const lunge = punchSide ? extension(cpu, -punchSide) : 0;
  if (lunge) {
    ctx.translate(600, 1100);
    ctx.rotate(-punchSide * 0.05 * lunge);
    ctx.scale(1 + 0.07 * lunge, 1 + 0.07 * lunge);
    ctx.translate(-600, -1100);
  }
  ctx.save();
  ctx.clip(torso);
  body(ctx, face, rival);
  ctx.restore();
  // Draw the extended glove last so the resting glove stays behind it.
  const frontSide = cpu.punch?.action === "PUNCH_R" ? -1 : 1;
  for (const side of [-frontSide, frontSide]) {
    const reach = extension(cpu, -side);
    const distance = cpu.guard ? 146 : 325 - reach * 210;
    const y = cpu.guard ? 280 : 330 + bob * 4 + cpu.windup * 110 - reach * 70;
    if (reach > 0 && !cpu.guard) {
      strikeArm(ctx, side, reach, y + reach * 70, 305 + reach * 60);
      continue;
    }
    opponentArm(ctx, side, distance, y, reach, cpu.guard);
    glove(ctx, side, 600 + side * distance, y, 305 + reach * 295, false, reach);
  }
  ctx.restore();
  if (!home) {
    for (const side of [-1, 1]) {
      const reach = extension(me, side);
      const x = 480 + side * (me.guard ? 128 : 314 - reach * 286 + 32 * reach * (1 - reach));
      const y = me.guard
        ? 298
        : 445 + bob - reach * 281 + (!me.hp ? fall * 260 : 0);
      glove(ctx, side, x, y, 288 - reach * 90, true, reach);
    }
    if (me.hurt) {
      ctx.fillStyle = "rgba(255,35,67," + me.hurt + ")";
      ctx.fillRect(0, 0, 960, 540);
    }
    const flash = Math.max(me.block, cpu.block, cpu.hurt);
    if (flash) {
      ctx.translate(480, me.block ? 265 : 189);
      ctx.fillStyle = cpu.hurt ? "#fff9c9" : "#ffdf39";
      for (let i = 0; i < 12; i++) {
        ctx.rotate(Math.PI / 6);
        ctx.fillRect(0, 130 - flash * 320, 6, flash * 180);
      }
    }
  }
  ctx.restore();
}
