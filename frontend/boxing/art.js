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

function glove(ctx, side, x, y, width, blue, reach = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(-side, 1);
  ctx.rotate(0.15 + reach * (blue ? 0.42 : 0.32));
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
  body(ctx, face, rival);
  for (const side of [-1, 1]) {
    const reach = extension(cpu, -side);
    const distance = cpu.guard ? 146 : 325 - reach * 210;
    const y = cpu.guard ? 280 : 330 + bob * 4 + cpu.windup * 110 - reach * 70;
    if (cpu.guard || reach) {
      ctx.strokeStyle = "#fff2e5";
      ctx.lineWidth = 85;
      ctx.beginPath();
      ctx.moveTo(600 + side * 345, 450);
      ctx.lineTo(600 + side * distance, y);
      ctx.stroke();
    }
    glove(ctx, side, 600 + side * distance, y, 305 + reach * 490, false, reach);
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
