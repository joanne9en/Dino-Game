"use strict";
const $ = (s) => document.getElementById(s),
  c = $("game").getContext("2d"),
  select = document.querySelectorAll("select"),
  ink = "#321f39",
  cream = "#fff2c6",
  gold = "#ffcf39";
const dinos = [
  ["薄荷暴龍", "#69e7a1", "#159875", "#104645"],
  ["蜜橘三角龍", "#ffad51", "#de593e", "#642839"],
  ["莓果劍龍", "#ff8ba3", "#c74475", "#602249"],
  ["藍莓甲龍", "#84befb", "#4863c2", "#262951"],
];
const maps = [
  [
    "#41cced",
    "#fff6d6",
    "#d49cb6",
    "#c06256",
    "#f99858",
    "#ffc557",
    "#aa4a3e",
    "#793042",
  ],
  [
    "#5cdbec",
    "#e7ffb7",
    "#84c1a0",
    "#238579",
    "#52af66",
    "#b8e860",
    "#915238",
    "#5d3442",
  ],
  [
    "#602857",
    "#ffbd64",
    "#a35165",
    "#5f3448",
    "#ae4a40",
    "#ff9043",
    "#612c3b",
    "#341936",
  ],
  [
    "#131d52",
    "#977acf",
    "#80548c",
    "#493667",
    "#8160a1",
    "#b2a3ed",
    "#49346c",
    "#281b4c",
  ],
];
let mode = 1,
  state = "menu",
  focus = 0,
  t = 0,
  d = 0,
  clock = 0,
  leaving = null,
  players = [],
  items = [],
  spawn = 0,
  high = 0,
  theme = 0,
  rand = Math.random,
  // Online race: { socket, code, dino, countdown, sent... } while in a room.
  online = null,
  lastLevel = 0,
  lastCountNum = 0,
  leaveHopSounded = false,
  leaveBannerSounded = false;
const sfx = window.DinoSfx;
const soundToggle = $("soundToggle");
function syncSoundButton() {
  if (!soundToggle || !sfx) return;
  const muted = sfx.isMuted();
  soundToggle.textContent = muted ? "音效 關" : "音效 開";
  soundToggle.classList.toggle("muted", muted);
}
if (soundToggle && sfx) {
  syncSoundButton();
  soundToggle.onclick = () => {
    sfx.toggleMute();
    syncSoundButton();
  };
}
const fsBtn = $("fullscreen");
function syncFsButton() {
  if (!fsBtn) return;
  const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  fsBtn.textContent = active ? "⛶ 退出全螢幕" : "⛶ 全螢幕";
}
if (fsBtn) {
  if (!document.fullscreenEnabled && !document.webkitFullscreenEnabled) {
    fsBtn.hidden = true;
  } else {
    fsBtn.onclick = () => {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
      } else {
        const root = document.documentElement;
        (root.requestFullscreen || root.webkitRequestFullscreen)?.call(root);
      }
    };
    document.addEventListener("fullscreenchange", syncFsButton);
    document.addEventListener("webkitfullscreenchange", syncFsButton);
    syncFsButton();
  }
}
// Small deterministic PRNG. Both browsers seed it with the server's number.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
try {
  high = Number(localStorage.dinoPixel) || 0;
} catch {}
select.forEach((s, i) => {
  if (i < 2) {
    dinos.forEach(([n]) => s.add(new Option(n)));
    s.selectedIndex = i;
    s.onfocus = () => (focus = i);
  }
  s.onchange = () => {
    if (i < 2) focus = i;
    else theme = s.selectedIndex % 4;
  };
});
const { sin, cos, PI } = Math;
function paint(p, f, s, w) {
  c.fillStyle = f;
  c.fill(p);
  if (s) {
    c.strokeStyle = s;
    c.lineWidth = w;
    c.stroke(p);
  }
}
function path(str, f, s, w = 3) {
  paint(new Path2D(str), f, s, w);
}
function oval(x, y, a, b, f, s, w = 3) {
  const p = new Path2D();
  p.ellipse(x, y, a, b, 0, 0, PI * 2);
  paint(p, f, s, w);
}
function box(x, y, w, h, f, r = 0, s, l = 3) {
  const p = new Path2D();
  p.rect(x, y, w, h);
  paint(p, f, s, l);
}
function at(x, y, k, fn) {
  c.save();
  c.translate(x, y);
  c.scale(k, k);
  fn();
  c.restore();
}
function text(str, x, y, size, color = cream) {
  c.font = Math.round(size * 0.61) + "px Pixel,monospace";
  c.fillStyle = color;
  c.fillText(str, x, y);
}
c.lineJoin = "round";
c.lineCap = "round";
c.imageSmoothingEnabled = false;
const sprites = new Map();
function stamp(id, x, y, scale, draw) {
  if (!sprites.has(id)) {
    const sheet = document.createElement("canvas");
    sheet.width = 48;
    sheet.height = 40;
    const g = sheet.getContext("2d");
    function r(x, y, w, h, color) {
      g.fillStyle = color;
      g.fillRect(Math.round(x), Math.round(y), w, h);
    }
    function e(x, y, a, b, color) {
      for (let j = -b + 1; j < b; j++) {
        const n = Math.round(a * Math.sqrt(1 - (j / b) ** 2));
        r(x - n, y + j, n * 2, 1, color);
      }
    }
    draw(r, e);
    const edge = document.createElement("canvas");
    edge.width = 48;
    edge.height = 40;
    const out = edge.getContext("2d");
    for (const [i, j] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ])
      out.drawImage(sheet, i, j);
    out.globalCompositeOperation = "source-in";
    out.fillStyle = "#241932";
    out.fillRect(0, 0, 48, 40);
    out.globalCompositeOperation = "source-over";
    out.drawImage(sheet, 0, 0);
    sprites.set(id, edge);
  }
  const z = Math.round(scale * 5);
  c.drawImage(
    sprites.get(id),
    Math.round(x) - 24 * z,
    Math.round(y) - 38 * z,
    48 * z,
    40 * z,
  );
}
function runner(i, x, y, size, phase, air = false, duck = false) {
  const [, f, a] = dinos[i],
    step = air ? 4 : Math.floor((phase * 2) / PI) % 4,
    up = step % 2;
  stamp("d" + i + step + duck, x, y, size, (r, e) => {
    const belly = "#ffe5a2",
      shine = "#d4ffcf",
      b = duck ? 30 : 24 - up;
    // Tail, feet and back plates.
    for (let j = 0; j < 15; j++) {
      const h = 2 + Math.floor(j * 0.48),
        v = b - 4 + Math.floor(j * 0.33) + up;
      r(3 + j, v, 1, h, a);
      r(3 + j, v, 1, h - 1, f);
    }
    if (i === 3) {
      e(5, b - 3, 4, 4, a);
      r(3, b - 6, 3, 2, "#c7cbff");
    }
    const stride = [-4, 0, 4, 0, 5][step];
    for (const sign of [-1, 1]) {
      const sx = 21 + sign * (5 + stride * 0.65),
        sy =
          step === 4 && sign < 0
            ? 34
            : (step < 2 ? sign < 0 : sign > 0)
              ? 33
              : 37;
      r(sx - 2, b + 2, 5, sy - b - 2, sign > 0 ? f : a);
      r(sx - 2, sy - 2, 7, 2, sign > 0 ? f : a);
      r(sx + 3, sy - 2, 2, 1, cream);
    }
    for (let n = 0; n < 4; n++) {
      const px = 9 + n * 4,
        py = b - 1 - n * 2 - (i === 2 && !duck ? 4 : 0);
      e(px, py, 3, i === 2 ? 5 : 3, i === 2 ? "#ff7542" : a);
      if (i === 2) r(px - 1, py - 4, 2, 3, gold);
    }
    e(21, b, 10, duck ? 5 : 8, a);
    e(22, b - 1, 10, duck ? 5 : 8, f);
    e(25, b + 2, 6, duck ? 3 : 5, belly);
    if (i === 3) {
      e(17, b - 3, 8, 5, a);
      for (let j = 0; j < 3; j++) r(11 + j * 4, b - 5, 3, 2, "#bfd9fc");
    } else {
      r(14, b - 3, 3, 2, a);
      r(18, b - 5, 2, 2, a);
      r(18, b - 1, 2, 1, a);
    }
    r(27, b - 1, 6, 3, a);
    r(28, b - 2, 5, 3, f);
    r(32, b, 2, 2, f);
    const h = duck ? 26 : 13 - up,
      m = duck ? 3 : 7;
    if (i === 1) {
      e(23, h, 7, m + 2, a);
      for (let j = 0; j < 3; j++) e(18, h - 4 + j * 4, 2, 2, cream);
    } else if (!duck) {
      for (let j = 0; j < 3; j++) r(20 + j, h + 3 - j * 4, 5, 3, a);
    }
    e(31, h, 9, m + 1, f);
    r(29, h - 2, 13, m + 2, f);
    r(36, h - 3, 6, 3, f);
    r(40, h - 1, 4, 4, f);
    r(32, h + 2, 11, 1, ink);
    if (!duck) {
      r(33, h + 3, 9, 3, ink);
      r(35, h + 5, 5, 1, "#ff8088");
      r(39, h + 3, 2, 1, "white");
      r(31, h + 6, 10, 2, belly);
      r(26, h - 6, 6, 1, shine);
      r(24, h - 5, 2, 1, shine);
    }
    r(40, h - 1, 1, 2, ink);
    r(28, h - (duck ? 3 : 4), 5, duck ? 4 : 6, "white");
    r(30, h - 3, 3, duck ? 4 : 5, ink);
    r(30, h - 3, 1, 1, "white");
    r(25, h + 1, 3, 1, "#ff8d86");
    if (i === 1) {
      for (let n = 0; n < 4; n++) {
        r(32 + n, h - m - n, 4 - n, 1, cream);
        r(39 + n, h - 3 - n, 4 - n, 1, cream);
      }
    }
    if (i === 3) r(24, h - m, 10, 2, a);
  });
}
function coin(x, y) {
  const frame = Math.floor(clock * 6) % 6;
  stamp("coin" + frame, x, y + 20, 1, (r, e) => {
    let w = [4, 4, 3, 2, 3, 4][frame];
    e(24, 34, w, 4, "#a95716");
    e(24, 33, w, 4, gold);
    r(24 - w, 32, 1, 3, cream);
    r(23, 31, 2, 4, "#ed8719");
    r(23, 30, 2, 1, "white");
  });
}
function hazard(kind) {
  const beat = Math.floor(clock * 7) % 2;
  stamp("h" + kind + beat, 0, 0, 1, (r, e) => {
    if (kind === 0) {
      for (let b of [-1, 1]) {
        r(22 + b * 6, 26 + b * 2, 4, 7, "#287452");
        r(22 + b * 4, 30 + b * 2, 5, 3, "#287452");
        r(23 + b * 6, 25 + b * 2, 2, 6, "#93d64c");
      }
      r(20, 22, 8, 16, "#297050");
      r(21, 20, 6, 17, "#78bc3c");
      r(22, 21, 2, 15, "#cbed66");
      for (let j = 0; j < 3; j++) r(25, 25 + j * 4, 1, 1, cream);
      r(20, 18, 8, 2, "#e23971");
      r(22, 16, 4, 4, "#ff7199");
      r(23, 18, 2, 2, gold);
    } else if (kind === 2) {
      for (let n = 0; n < 15; n++) {
        let y = 16 + (beat ? 1 : -1) * Math.floor(n * 0.58);
        r(22 + n, y, 1, Math.ceil((16 - n) * 0.5), "#a855c8");
        r(22 + n, y, 1, 2, "#f5b4ef");
      }
      e(23, 18, 8, 3, "#8140a1");
      e(18, 16, 5, 4, "#e391f6");
      r(12, 16, 6, 3, "#ff9928");
      r(9, 18, 5, 1, gold);
      r(15, 14, 3, 2, "white");
      r(15, 15, 2, 2, ink);
    } else if (kind === 4) {
      for (let x of [17, 29]) r(x, 25, 3, 13, "#824733");
      r(15, 26, 18, 6, cream);
      for (let j = 0; j < 6; j++)
        for (let x of [15, 21, 27])
          r(x + Math.floor(j / 2), 26 + j, 3, 1, "#eb503a");
    } else if (kind === 3) {
      r(16, 29, 16, 9, "#8f422e");
      r(18, 30, 14, 2, "#cc6740");
      e(18, 33, 4, 5, "#ffbb65");
      e(18, 33, 2, 3, "#894130");
    } else if (kind === 1) {
      r(15, 32, 18, 6, "#693c47");
      r(17, 29, 14, 7, "#ac5753");
      r(19, 26, 9, 6, "#d9855c");
      r(19, 26, 8, 2, "#ffbe80");
    } else {
      e(24, 31, 7, 7, "#b4582c");
      e(23, 30, 6, 6, "#ffd165");
      for (let j = 0; j < 5; j++) {
        const a = j * 1.26 + beat * 0.5;
        r(22 + 4 * cos(a), 29 + 4 * sin(a), 2, 2, "#b4582c");
      }
    }
  });
}
function landscape(h, y, d) {
  const [sky, haze, far, cliff, rim, top, soil, deep] = maps[theme];
  const H = Math.round(y / 5);
  function tile(x, y, w, h, col) {
    c.fillStyle = col;
    c.fillRect(Math.floor(x) * 5, Math.floor(y) * 5, w * 5, h * 5);
  }
  function disc(x, y, r, f) {
    for (let j = -r + 1; j < r; j++) {
      let w = Math.round(Math.sqrt(r * r - j * j));
      tile(x - w, y + j, w * 2, 1, f);
    }
  }
  const gradient = c.createLinearGradient(0, 0, 0, y);
  gradient.addColorStop(0, sky);
  gradient.addColorStop(1, haze);
  tile(0, 0, 240, H + 1, gradient);
  for (let j = 0; j < 22; j++)
    tile(
      (j * 71) % 240,
      H * 0.43 + (j % 9) * 3,
      7 + (j % 7) * 5,
      1,
      "#ffffff35",
    );
  disc(181, H * 0.28, 16, "#fff4b845");
  disc(181, H * 0.28, 12, "#fff6b5");
  if (theme === 3) {
    disc(185, H * 0.28 - 3, 11, "#494385");
    for (let j = 0; j < 60; j++) {
      let x = (j * 113) % 240,
        b = (j * j) % 46;
      tile(x, b, 1, 1, cream);
      if (j % 9 === 0) {
        tile(x - 1, b, 3, 1, cream);
        tile(x, b - 1, 1, 3, cream);
      }
    }
  } else
    for (let j = 0; j < 5; j++) {
      let x = ((j * 71 + 350 - ((d * 0.01) % 350)) % 350) - 55,
        b = H * (0.18 + 0.1 * (j % 3));
      for (let [dx, dy, w] of [
        [0, 0, 45],
        [6, -3, 31],
        [15, -6, 18],
        [19, -9, 10],
        [49, 0, 5],
      ])
        tile(x + dx, b + dy, w, 3, theme === 2 ? "#fc9060" : cream);
      tile(x, b + 2, 45, 2, "#ffc3b080");
    }
  for (let layer = 0; layer < 2; layer++) {
    const scroll = d * (layer ? 0.048 : 0.018),
      f = layer ? cliff : far;
    for (let x = 0; x < 240; x++) {
      const n = x + Math.floor(scroll),
        z = n % 91,
        j = Math.floor(n / 91),
        u = Math.abs(z - 43);
      let height =
        theme === 2
          ? 0.87 - u * 0.017
          : theme === 1
            ? 0.28 + 0.18 * cos(n * 0.12) + 0.11 * cos(n * 0.32)
            : u < 10
              ? 0.82
              : u < 16
                ? 0.72
                : u < 21
                  ? 0.48
                  : u < 30
                    ? 0.32
                    : 0.17;
      height = Math.max(0.06, height);
      const b =
        Math.floor(
          (H *
            (1 -
              (layer ? 0.65 : 0.93) * (0.92 + 0.16 * sin(j * 23)) * height)) /
            2,
        ) * 2;
      tile(x, b, 1, H - b, f);
      if (layer) {
        if (z < 43 && z % 11 < 5) tile(x, b, 1, H - b, "#ffcb852f");
        tile(x, b, 1, 2, rim);
        if (theme === 2 && u < 9)
          tile(x, b, 1, 4 + Math.floor(4 * sin(z)), gold);
        if (theme === 1) tile(x, b + 2, 1, 6, "#97dd67");
        if (theme !== 1 && b < H - 15) tile(x, H - 14, 1, 2, "#37183836");
      }
    }
  }
  if (theme === 1)
    for (let j = 0; j < 6; j++) {
      let x = j * 55 - (Math.floor(d * 0.065) % 55);
      tile(x, H - 32, 6, 32, "#653550");
      tile(x + 4, H - 32, 2, 32, "#a65d48");
      for (let n = -1; n <= 1; n++) {
        disc(x + n * 10, H - 30 + Math.abs(n) * 5, 10, "#126657");
        disc(x + n * 10, H - 34 + Math.abs(n) * 5, 9, "#3aaf66");
        disc(x + n * 10 - 2, H - 38 + Math.abs(n) * 5, 5, "#a3da57");
      }
    }
  for (let j = 0; j < 14; j++) {
    let x = j * 21 - (Math.floor(d * 0.098) % 21);
    disc(x, H, 7, deep);
    disc(x - 3, H - 2, 5, soil);
    for (let k = -3; k <= 3; k++)
      tile(
        x + k * 2,
        H - 8 + Math.abs(k) * 2,
        2,
        9,
        theme === 2 ? "#ed5d37" : k % 2 ? "#296462" : "#539866",
      );
    tile(x - 1, H - 10, 4, 3, "#fc8099");
  }
  tile(0, H - 3, 240, 42, deep);
  for (let j = 0; j < 64; j++) {
    let x = j * 4 - (Math.floor(d / 5) % 12);
    tile(x, H + 3, 4, 4 + (j % 3), soil);
    tile(x, H + 4, 3, 1, "#ffdf8944");
    tile(x, H + 10 + (j % 5) * 2, 3, 2, soil);
    tile(x, H + 22 + (j % 3) * 3, 2, 1, soil);
  }
  tile(0, H - 3, 240, 7, top);
  tile(0, H - 4, 240, 1, cream);
  for (let j = 0; j < 23; j++) {
    let x = j * 12 - (Math.floor(d / 5) % 12);
    tile(x, H - 2, 4, 1, cream);
    tile(x + 6, H, 2, 1, rim);
    tile(x, H + 4, 10, 2, rim);
    tile(x + 1, H + 6, 4, 1, rim);
  }
}
const REVIVE_COST = 52;
const earned = p => p.coins + (p.revived ? REVIVE_COST : 0);
const score = (p) => Math.floor(p.time * 10) + (earned(p) + p.bonus) * 10;
const powers = {
  shield: ["護盾", "#73cdff", 0, ["0111110","1111111","1112111","1112111","0112110","0011100","0001000"]],
  magnet: ["磁鐵", "#ff798c", 5, ["2200022","2200022","1100011","1100011","1100011","0111110","0011100"]],
  star: ["無敵", "#ffe261", 3, ["0001000","0011100","1111111","0112110","0011100","0110110","0100010"]],
  ice: ["冰凍", "#80efff", 3, ["1001001","0101010","0011100","1112111","0011100","0101010","1001001"]],
  fog: ["迷霧", "#d8cafa", 2, ["0001100","0011110","0111111","1111111","0000000","2111120","0011112"]],
  double: ["雙倍", "#ffc056", 5, ["0001110","1001001","0100001","0010010","0100100","1001000","0001111"]],
};
let obstacleIndex = 0;
function nextPower(random = Math.random) {
  const keys = Object.keys(powers).filter(key => mode === 2 || key !== "fog");
  return keys[Math.floor(random() * keys.length)];
}
// Pickups are per runner. Never advance the shared obstacle RNG here.
function updateDrop(p, j, distance) {
  if (p.drop) {
    p.drop.x -= distance;
    if (p.drop.x < 0) p.drop = null;
  }
  if (p.remote) return;
  if (t + 1e-9 >= p.nextDrop) {
    const x = [1000, 835, 1150, 680].find(pos =>
      items.every(item => Math.abs(item.x + p.delay - pos) > 155));
    const random = p.dropRandom ?? Math.random;
    p.drop = {key: nextPower(random), x: x ?? 960};
    p.nextDrop += 5 + random() * 5;
  }
  if (p.alive && p.drop && Math.abs(p.drop.x - 240) < 55 && p.y < 128) {
    collect(p, j, p.drop.key);
    p.drop = null;
  }
}
function revive(j) {
  const p = players[j];
  if (state !== "play" || !p || p.remote || p.alive || p.revived ||
      p.coins < REVIVE_COST || !(p.offer > t)) return;
  p.coins -= REVIVE_COST;
  p.revived = p.alive = true;
  p.offer = p.y = p.v = 0;
  p.motion = p.key = false;
  p.jumpUntil = -1;
  p.until.star = t + 2;
  burst(p, "powerup", 0, { key: "star", label: "復活無敵!" });
  sfx?.revive();
  if (online) online.snapAt = -1;
}
function reviveButtons() {
  for (let j = 0; j < 2; j++) {
    const p = players[j], button = $("revive" + j);
    button.hidden = state !== "play" || !p || p.remote || !(p.offer > t);
    if (!button.hidden) {
      button.style.top = (100 * (j + 0.5) / mode) + "%";
      button.textContent = (online ? "" : "P" + (j + 1) + "　") +
        "花 52 枚金幣復活 [" + (j ? "F" : "R") + "]　" + Math.ceil(p.offer - t) + " 秒";
    }
  }
}
$("revive0").onclick = () => revive(0);
$("revive1").onclick = () => revive(1);
function active(p, key) {
  return p.until[key] > t;
}
function collect(p, j, key) {
  if (key === "shield") p.shield = true;
  else if (key === "fog") {
    if (online) send({type: "input", action: "fog"});
    else players[1 - j].until.fog = t + powers.fog[2];
    p.sentFog = t + 1;
  } else p.until[key] = t + powers[key][2];
  const labels = {
    shield: "護盾啟動!",
    magnet: "磁鐵 5s!",
    star: "無敵 3s!",
    ice: "冰凍減速!",
    fog: "施放迷霧!",
    double: "雙倍金幣!",
  };
  burst(p, "powerup", 0, { key, label: labels[key] || powers[key][0] });
  if (!p.remote) sfx?.powerup(key);
}
function warnBlink(left) {
  if (left > 1.25) return { warning: false, on: true };
  const freq = left < 0.55 ? 42 : 24;
  return { warning: true, on: reducedMotion.matches ? true : sin(clock * freq) > -0.15 };
}
function badge(key, x, y, scale) {
  const [, color, , pixels] = powers[key];
  at(Math.round(x), Math.round(y), scale, () => {
    box(-25,-25,50,50,ink,0,color,4);
    pixels.forEach((row, i) => {
      for (let j = 0; j < 7; j++) {
        if (row[j] === "0") continue;
        c.fillStyle = row[j] === "2" ? cream : color;
        c.fillRect(j * 5 - 17, i * 5 - 17, 5, 5);
      }
    });
  });
}
function powerDisplay(p, h) {
  if (!p.alive) return;
  if (active(p, "ice")) {
    const left = p.until.ice - t;
    const blink = warnBlink(left);
    if (blink.on) {
      c.save();
      c.globalAlpha = blink.warning ? 0.55 : 0.85;
      c.strokeStyle = "#80efff";
      c.lineWidth = 10;
      c.strokeRect(5, 5, 1190, h - 10);
      if (!reducedMotion.matches) {
        c.fillStyle = "#e6fbff";
        for (let i = 0; i < 14; i++) {
          const sx = ((i * 173 + clock * 42) % 1200);
          const sy = ((i * 89 + clock * (70 + (i % 3) * 25)) % (h - 20)) + 10;
          c.fillRect(Math.round(sx), Math.round(sy), 6, 6);
        }
      }
      c.restore();
    }
  }
  if (active(p, "fog")) {
    const left = p.until.fog - t;
    const blink = warnBlink(left);
    c.save();
    c.globalAlpha = Math.min(1, left * 4) * (blink.warning && !blink.on ? 0.5 : 1);
    box(0, 71, 1200, h - 71, "#e9e1ff55");
    for (let i = 0; i < 18; i++) {
      const x = (i * 197 + (reducedMotion.matches ? 0 : clock * 85)) % 1550 - 350;
      box(x, 80 + (i * 61) % (h - 88), 345, 48, "#f9faff72");
    }
    c.restore();
  }
  let x = 25;
  for (const [key, [label, color, duration]] of Object.entries(powers)) {
    if (key === "shield" ? !p.shield : !active(p, key)) continue;
    const left = key === "shield" ? 99 : Math.max(0, p.until[key] - t);
    const blink = key === "shield" ? { warning: false, on: true } : warnBlink(left);
    if (blink.warning && !p.remote) sfx?.warnTick();
    const width = key === "shield" ? 132 : 172;
    const borderCol = blink.warning ? (blink.on ? "#ff685f" : cream) : color;
    c.save();
    if (blink.warning && !blink.on) c.globalAlpha = 0.55;
    box(x, h - 50, width, 43, ink, 0, borderCol, blink.warning ? 3 : 2);
    badge(key, x + 21, h - 30, 0.55);
    c.fillStyle = blink.warning && blink.on ? "#fff2c6" : color;
    c.font = "bold 20px system-ui";
    c.fillText(
      key === "shield" ? label + " ON" : label + " " + left.toFixed(1) + "s",
      x + 43,
      h - 23,
    );
    // Live shrinking duration bar on timed items; subtle cyan shimmer bar on shield.
    const barW = width - 12;
    if (duration > 0) {
      const ratio = Math.max(0, Math.min(1, left / duration));
      c.fillStyle = "#191124";
      c.fillRect(x + 6, h - 14, barW, 5);
      c.fillStyle = blink.warning ? "#ff685f" : color;
      c.fillRect(x + 6, h - 14, Math.round(barW * ratio), 5);
    } else {
      const pulse = 0.55 + 0.45 * sin(clock * 6);
      c.fillStyle = color;
      c.globalAlpha *= pulse;
      c.fillRect(x + 6, h - 14, barW, 4);
    }
    c.restore();
    x += width + 10;
  }
  if (p.sentFog > t) {
    box(x,h - 50,158,43,ink,0,"#d8cafa",2);
    c.font = "bold 20px system-ui";
    c.fillStyle = cream;
    c.fillText("已施放迷霧", x + 23, h - 22);
  }
}
// Effects use elapsed animation time and never consume the shared course RNG.
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function effects(p, y, k) {
  for (const fx of p.fx) {
    const age = (clock - fx.at) / fx.life;
    if (age >= 1) continue;
    c.save();
    c.globalAlpha = 1 - age * age;
    if (fx.type === "coin" || fx.type === "double") {
      const top = y - k * fx.height - 32 - age * 44;
      const sz = fx.type === "double" ? 36 : 30;
      text(fx.type === "double" ? "+20" : "+10", 271, top + 3, sz, ink);
      text(fx.type === "double" ? "+20" : "+10", 269, top, sz, fx.type === "double" ? "#fff59e" : gold);
    } else if (fx.type === "powerup") {
      const col = powers[fx.meta?.key]?.[1] || gold;
      const top = y - k * 140 - age * 54;
      c.font = "bold 24px system-ui";
      c.fillStyle = ink;
      c.fillText(fx.meta?.label || "", 190, top + 3);
      c.fillStyle = col;
      c.fillText(fx.meta?.label || "", 188, top);
      c.strokeStyle = col;
      c.lineWidth = 5 * (1 - age);
      c.beginPath();
      c.arc(240, y - k * 72, (48 + age * 120) * k, 0, PI * 2);
      c.stroke();
      for (let i = 0; i < 10; i++) {
        const a = (PI * 2 * i) / 10 + age * 1.4;
        const r = (36 + age * 95) * k;
        c.fillStyle = i % 2 ? cream : col;
        c.fillRect(240 + cos(a) * r - 4, y - k * 72 + sin(a) * r - 4, 8, 8);
      }
    } else if (fx.type === "shield_break") {
      // Dramatic shield shatter with flashing cyan shockwave + shards + label.
      if (age < 0.4 && sin(age * 45) > -0.2) {
        c.strokeStyle = "#73cdff";
        c.lineWidth = 12;
        c.strokeRect(4, 4, 1192, 660 / mode - 8);
      }
      c.strokeStyle = sin(age * 40) > 0 ? "#bafaff" : "#73cdff";
      c.lineWidth = 8 * (1 - age);
      c.beginPath();
      c.arc(240, y - k * 72, (70 + age * 155) * k, 0, PI * 2);
      c.stroke();
      for (let i = 0; i < 18; i++) {
        const a = (PI * 2 * i) / 18;
        const r = (52 + age * 165) * k;
        c.fillStyle = ["#73cdff", "#bafaff", cream][i % 3];
        c.fillRect(240 + cos(a) * r - 5, y - k * 72 + sin(a) * r - 5 + age * age * 46, 10, 10);
      }
      const top = y - k * 145 - age * 48;
      c.font = "bold 26px system-ui";
      c.fillStyle = ink;
      c.fillText("護盾破裂!", 186, top + 3);
      c.fillStyle = "#bafaff";
      c.fillText("護盾破裂!", 184, top);
    } else if (fx.type === "star_smash") {
      for (let i = 0; i < 12; i++) {
        const a = (PI * 2 * i) / 12 + age * 2;
        const r = (30 + age * 130) * k;
        c.fillStyle = i % 2 ? gold : cream;
        c.fillRect(240 + cos(a) * r - 4, y - k * 65 + sin(a) * r - 4, 9, 9);
      }
    } else {
      const hit = fx.type === "hit";
      if (hit && age < 0.32) {
        c.strokeStyle = "#ff705a";
        c.lineWidth = 14;
        c.strokeRect(0, 0, 1200, 660 / mode);
      }
      for (let i = 0; i < 12; i++) {
        const a = PI * i / 11;
        c.fillStyle = hit ? [gold, "#ff685f", cream][i % 3] : cream;
        const spread = (hit ? 190 : 120) * k * age;
        c.fillRect(240 + cos(a) * (spread + 26), y - k * (hit ? 62 : 5)
          - sin(a) * spread * (hit ? 1.6 : 0.55) + 42 * age * age, 8, 8);
      }
    }
    c.restore();
  }
}
function burst(p, type, height = 0, meta = null) {
  if (reducedMotion.matches && type !== "powerup" && type !== "shield_break") return;
  p.fx = p.fx.filter(f => clock - f.at < f.life);
  const life = type === "land" ? 0.25 : type === "powerup" || type === "shield_break" ? 0.78 : 0.52;
  p.fx.push({type, height, meta, at: clock, life});
}
function lane(index) {
  const menu = state === "menu",
    p = players[index],
    h = 660 / mode,
    y = mode === 1 ? 490 : 273,
    k = mode === 1 ? 1 : 0.64;
  c.save();
  c.translate(0, index * h);
  c.beginPath();
  c.rect(0, 0, 1200, h);
  c.clip();
  landscape(h, y, menu ? d : d - p.delay);
  if (menu) {
    const hop = menuHop();
    oval(798, y, 180 * (1 - hop / 400), 16, "#60263a44");
    runner(
      focus === 0 ? select[0].selectedIndex : select[1].selectedIndex,
      798,
      y - hop,
      1.95,
      clock * 4,
      hop > 0,
    );
    at(1095, y, 1.2, () => hazard(0));
    box(639, 38, 320, 53, ink, 27, cream);
    text("BEST " + String(high).padStart(5, "0"), 700, 74, 28, gold);
    text(
      "P" + (focus + 1) + "   " + dinos[select[focus].selectedIndex][0],
      684,
      585,
      36,
    );
  } else {
    for (let item of items) {
      const x = item.x + p.delay;
      if (x < -600 || x > 1700) continue;
      at(x, y, k, () => hazard(item.type));
      item.coins.forEach((q, j) => {
        if (!q.taken[index]) coin(x + q.dx, y - k * q.height);
      });
    }
    if (p.drop && p.alive) {
      const {key, x} = p.drop, py = y - 87 * k + sin(clock * 6) * 6;
      const dropCol = powers[key][1];
      if (!reducedMotion.matches) {
        c.save();
        const pulse = 0.55 + 0.45 * sin(clock * 8);
        c.strokeStyle = dropCol;
        c.globalAlpha = 0.35 + pulse * 0.45;
        c.lineWidth = 4;
        c.beginPath();
        c.arc(Math.round(x), Math.round(py), 34 + pulse * 7, 0, PI * 2);
        c.stroke();
        c.fillStyle = cream;
        for (let s = 0; s < 4; s++) {
          const ang = clock * 3.5 + (s * PI) / 2;
          c.fillRect(Math.round(x + cos(ang) * 38) - 2, Math.round(py + sin(ang) * 38) - 2, 5, 5);
        }
        c.restore();
      }
      badge(key, x, py, 1);
      box(x - 32, py - 63, 64, 29, ink, 0, dropCol, 2);
      c.fillStyle = dropCol;
      c.font = "bold 19px system-ui";
      c.fillText(powers[key][0], x - 19, py - 42);
    }
    if (p.alive) {
      oval(240, y, 76 * k, 9 * k, "#61233e4d");
      if (!p.y)
        for (let j = 0; j < 6; j++) {
          let f = (d / 180 + j / 6) % 1;
          oval(
            192 - k * f * 130,
            y - k * f * 30,
            16 * k * f,
            13 * k * f,
            "#fff0b7aa",
          );
        }
      const cy = y - k * (p.y + 73);
      // Magnet inward pulse rings (blink in final 1.25s).
      if (active(p, "magnet")) {
        const mb = warnBlink(p.until.magnet - t);
        if (mb.on) {
          c.save();
          c.strokeStyle = "#ff798c";
          c.lineWidth = 3;
          for (let r = 0; r < 2; r++) {
            const prog = (clock * 1.6 + r * 0.5) % 1;
            const rad = (1 - prog) * 145 * k + 35 * k;
            c.globalAlpha = prog * (mb.warning ? 0.9 : 0.65);
            c.beginPath();
            c.arc(240, cy, rad, 0, PI * 2);
            c.stroke();
          }
          c.restore();
        }
      }
      // Double-coin orbiting golden glints (blink in final 1.25s).
      if (active(p, "double")) {
        const db = warnBlink(p.until.double - t);
        if (db.on) {
          c.save();
          for (let s = 0; s < 5; s++) {
            const ang = clock * 4.5 + (s * PI * 2) / 5;
            c.fillStyle = s % 2 ? "#fff49e" : "#ffc056";
            c.fillRect(240 + cos(ang) * 96 * k - 3, cy + sin(ang) * 70 * k - 3, 7, 7);
          }
          c.restore();
        }
      }
      // Shield & Star energy aura (Star blinks urgently in final 1.25s).
      const hasStar = active(p, "star");
      if (p.shield || hasStar) {
        const sb = hasStar ? warnBlink(p.until.star - t) : { warning: false, on: true };
        if (sb.on || p.shield) {
          const drawStar = hasStar && sb.on;
          const pulse = 1 + 0.045 * sin(clock * (drawStar ? 14 : 6));
          oval(
            240,
            cy,
            115 * k * pulse,
            109 * k * pulse,
            drawStar ? "#ffee6b4c" : "#57dcff40",
            drawStar ? (sb.warning ? "#fff7c0" : gold) : "#bafaff",
            drawStar ? 6 : 5,
          );
          if (!reducedMotion.matches) {
            c.save();
            c.strokeStyle = drawStar ? "#fff8ba" : "#d8fbff";
            c.lineWidth = 4;
            for (let arcIdx = 0; arcIdx < 2; arcIdx++) {
              const a0 = clock * (drawStar ? 6.5 : 3.2) + arcIdx * PI;
              c.beginPath();
              c.arc(240, cy, 102 * k * pulse, a0, a0 + 0.95);
              c.stroke();
            }
            c.restore();
          }
        }
      }
      runner(p.i, 240, y - p.y * k, k, t * 15, p.y > 0, p.crouch());
    } else {
      box(182, y - 64, 116, 48, ink);
      c.font = "bold 24px system-ui";
      c.fillStyle = "#ffaca0";
      c.fillText(p.offer > t ? "待復活" : "出局", p.offer > t ? 204 : 216, y - 31);
    }
    effects(p, y, k);
    const tag = p.name;
    box(20, 16, 303, 51, ink, 25, online && !index ? gold : cream);
    const tagColor = online && !index ? gold : cream;
    c.font = tag.length > 2 ? "bold 19px system-ui" : "bold 22px system-ui";
    c.fillStyle = tagColor;
    c.fillText(tag, 32, 50, 91);
    text(String(score(p)).padStart(5, "0"), 133, 51, 26, tagColor);
    if (online && !p.alive && !p.offer && index === 0 && (players[1]?.alive || players[1]?.offer))
      text("等待對手完賽…", 470, y - 120, 34, ink);
    at(229, 42, 0.65, () => coin(0, 0));
    text(p.coins, 251, 50, 22, gold);
    if (mode === 2) {
      const other = players[1 - index];
      const gap = earned(p) - earned(other);
      const label = p.offer ? "等待復活" : !p.alive ? "出局" : !other.alive ? "存活中"
        : gap === 0 ? "收集數持平" : gap > 0 ? "累計多收集 " + gap : "累計少收集 " + -gap;
      const color = !p.alive ? "#ff958e" : gap > 0 || !other.alive ? "#76f4bc" : cream;
      box(354, 16, 402, 51, ink, 0, color);
      text((Math.floor(p.time * 10) / 10).toFixed(1) + "s", 375, 51, 27, cream);
      c.font = "bold 23px system-ui";
      c.fillStyle = color;
      c.fillText(label, 536, 50, 201);
    } else {
      box(475, 16, 250, 51, ink, 25, cream);
      text("BEST " + String(Math.max(high, score(p))).padStart(5, "0"), 512, 51, 26, gold);
    }
    powerDisplay(p, h);
    drawLevel(p);
    if (index) box(0, 0, 1200, 5, ink);
    if (online && !index) {
      // Gold frame marks your own lane.
      c.strokeStyle = gold;
      c.lineWidth = 8;
      c.strokeRect(4, 4, 1192, h - 8);
    }
  }
  c.restore();
}
const controls = $("controls").textContent, rules = $("rules").textContent;
let saveSolo, replay, remainder = 0;
function beginSolo(request) {
  if (!request) return start(1);
  state = "menu";
  $("menu").hidden = true;
  $("dialog").hidden = false;
  $("title").textContent = "準備賽道中…";
  $("result").textContent = "正在連線計分";
  $("resume").disabled = true;
  saveSolo = request;
  request.then(round => {
    if (request !== saveSolo) return;
    $("resume").disabled = false;
    start(1, round);
  });
}
function requestSolo() {
  return window.Arcade?.player().token ? Arcade.soloRound().catch(() => null) : null;
}
function start(n, round = null) {
  if (round) rand = seeded(round.seed);
  else if (replay) rand = Math.random;
  saveSolo = n === 1 ? round : null;
  remainder = 0;
  replay = round ? {frame: 0, inputs: [], duck: false, revived: false} : null;
  $("podium").hidden = true;
  $("controls").textContent = online ? "金框是你　↑ 跳躍　↓ 蹲下" : controls;
  $("rules").textContent = n === 2 ? "先比存活時間（0.1 秒） · 同時出局比金幣" : rules;
  mode = n;
  state = "play";
  spawn = t = d = 0;
  lastLevel = 0;
  lastCountNum = 0;
  previousType = -1;
  obstacleIndex = 0;
  items = [];
  if (!online) sfx?.startBgm();
  players = Array.from({ length: n }, (_, j) => ({
    name: online?.names?.[j] || (j === 0 ? window.Arcade?.player().name : null)
      || (online ? (j ? "對手" : "你") : "P" + (j + 1)),
    i: online && j ? (online.peerDino ?? 1) : select[j].selectedIndex,
    remote: Boolean(online && j),
    dropRandom: round && !j ? seeded(round.drop_seed) : null,
    nextDrop: 5,
    drop: null,
    offer: 0,
    revived: false,
    delay: 0,
    shield: false,
    until: {},
    bonus: 0,
    jumpUntil: -1,
    fx: [],
    time: 0,
    coins: 0,
    alive: true,
    y: 0,
    v: 0,
    key: false,
    motion: false,
    crouch() {
      return !this.y && (this.key || this.motion);
    },
  }));
  $("menu").hidden = $("dialog").hidden = $("room").hidden = true;
  // An online race cannot be paused.
  $("pause").hidden = Boolean(online);
}
function tryJump(p) {
  if (p.jumpUntil < t || p.y || p.v || p.crouch()) return;
  p.jumpUntil = -1;
  p.v = 890;
  if (!p.remote) sfx?.jump();
  if (online && !p.remote) send({ type: "input", action: "jump" });
}
function input(j, a, source = "motion") {
  let p = players[j];
  if (!p) return;
  if (a === "stand") p[source] = false;
  if (state !== "play" || !p.alive) return;
  if (a === "duck") p[source] = true;
  if (a === "jump") p.jumpUntil = t + 0.15;
  tryJump(p);
}
window.dinoInput = (j, a) => input(j, a);
addEventListener("dino-action", (e) =>
  input(e.detail.player ?? 0, e.detail.action),
);
function pause() {
  if (online) return;
  if (state === "pause") {
    state = "play";
    $("dialog").hidden = true;
    sfx?.startBgm();
    return;
  }
  if (state !== "play") return;
  state = "pause";
  sfx?.stopBgm();
  $("dialog").hidden = false;
  $("title").textContent = "遊戲暫停";
  $("result").textContent = "跳過地面障礙，蹲下閃避翼龍";
  $("resume").textContent = "繼續";
}
// Leaving the menu: the big dino jumps, then the start banner shows.
const HOP_START = 0.1;
const HOP_TIME = 0.7;
const HOP_HEIGHT = 115;
const BANNER_AT = 0.85;
const LEAVE_END = 1.95;
function leaveMenu(n) {
  if (state !== "menu" || leaving) return;
  sfx?.unlock();
  leaveHopSounded = false;
  leaveBannerSounded = false;
  leaving = { n, t: 0, request: n === 1 ? requestSolo() : null };
  $("menu").classList.add("leaving");
}
function menuHop() {
  if (!leaving) return 0;
  const p = (leaving.t - HOP_START) / HOP_TIME;
  return p > 0 && p < 1 ? 4 * HOP_HEIGHT * p * (1 - p) : 0;
}
function leaveStep(dt) {
  if (!leaving) return;
  leaving.t += dt;
  if (!leaveHopSounded && leaving.t >= HOP_START) {
    leaveHopSounded = true;
    sfx?.jump();
  }
  if (!leaveBannerSounded && leaving.t >= BANNER_AT) {
    leaveBannerSounded = true;
    sfx?.countdown(true);
  }
  if (leaving.t < LEAVE_END) return;
  const { n, request } = leaving;
  leaving = null;
  $("menu").classList.remove("leaving");
  if (n === 1) beginSolo(request);
  else start(n);
}
function leaveBanner() {
  if (!leaving || leaving.t < BANNER_AT) return;
  const grow = Math.min(1, (leaving.t - BANNER_AT) / 0.25);
  const scale = 1 + (1 - grow) * 1.4;
  c.save();
  c.globalAlpha = grow;
  // Over the dino, to the right of the menu panel.
  c.translate(830, 330);
  c.scale(scale, scale);
  box(-250, -75, 500, 150, ink, 0, gold, 5);
  c.textAlign = "center";
  text("遊戲開始！", 0, 30, 150, gold);
  c.restore();
}
$("solo").onclick = () => leaveMenu(1);
$("duo").onclick = () => leaveMenu(2);
$("pause").onclick = pause;
$("resume").onclick = () => {
  if (online) return rematch();
  if (state === "pause") pause();
  else if (mode === 1) beginSolo(requestSolo());
  else start(mode);
};
$("home").onclick = () => {
  sfx?.stopBgm();
  saveSolo = replay = null;
  $("resume").disabled = false;
  leave();
  $("controls").textContent = controls;
  $("rules").textContent = rules;
  $("podium").hidden = true;
  state = "menu";
  mode = 1;
  theme = select[2].selectedIndex % 4;
  $("pause").hidden = $("dialog").hidden = true;
  $("menu").hidden = false;
};
onkeydown = onkeyup = (e) => {
  if (state === "menu") return;
  const name = e.code,
    down = e.type === "keydown";
  if (down && !e.repeat && (name === "KeyR" || name === "KeyF")) revive(name === "KeyR" ? 0 : 1);
  if (name === "Escape" && down && !e.repeat) pause();
  if (!["ArrowUp", "ArrowDown", "KeyW", "KeyS"].includes(name)) return;
  e.preventDefault();
  if (e.repeat) return;
  const duck = name === "KeyS" || name === "ArrowDown";
  if (down || duck)
    input(
      online ? 0 : +name.startsWith("Key"),
      duck ? (down ? "duck" : "stand") : "jump",
      "key",
    );
};
onblur = () => {
  players.forEach((p) => (p.key = false));
  if (state === "play") pause();
};
function podium(results, labels) {
  const [a, b] = results;
  const diff = a.ticks - b.ticks || a.coins - b.coins;
  const winner = diff === 0 ? -1 : diff > 0 ? 0 : 1;
  $("title").textContent = winner < 0 ? "平手！" : labels[winner] + " 獲勝！";
  const panel = $("podium");
  panel.replaceChildren();
  panel.hidden = false;
  results.forEach(({ticks, coins, bonus = 0}, i) => {
    const card = document.createElement("div");
    if (winner === i) card.className = "winner";
    for (const value of [labels[i], (ticks / 10).toFixed(1) + " 秒", "收集 " + coins + " 枚",
      ticks + (coins + bonus) * 10 + " 分" + (bonus ? "（含加倍）" : "")]) {
      const line = document.createElement("div");
      line.textContent = value;
      card.append(line);
    }
    panel.append(card);
  });
  $("result").textContent = a.ticks !== b.ticks
    ? "存活時間相差 " + (Math.abs(a.ticks - b.ticks) / 10).toFixed(1) + " 秒"
    : diff ? "同時出局，金幣多 " + Math.abs(diff) + " 枚" : "存活時間與金幣數相同";
}
function end() {
  if (online) return;
  sfx?.stopBgm();
  state = "over";
  $("pause").hidden = true;
  $("dialog").hidden = false;
  const scores = players.map(score);
  high = Math.max(high, ...scores);
  try {
    localStorage.dinoPixel = high;
  } catch {}
  if (mode === 2) {
    const res = players.map(p => ({ticks: Math.floor(p.time * 10), coins: earned(p), bonus: p.bonus}));
    podium(res, players.map(p => p.name));
    const diff = res[0].ticks - res[1].ticks || res[0].coins - res[1].coins;
    sfx?.result(diff === 0 ? "draw" : "win");
  } else {
    sfx?.result("lose");
    $("title").textContent = "遊戲結束";
    $("result").textContent = scores[0] + " 分　·　" + "收集 " + earned(players[0]) + " 枚金幣";
    const round = saveSolo;
    if (round) {
      const line = $("result").textContent;
      $("result").textContent += "　·　儲存中…";
      round.submit({...takeBlock(), final: true}).then(result => {
        if (round !== saveSolo || state !== "over") return;
        $("result").textContent = result
          ? result.score + " 分　·　" + Arcade.message("saved")
          : line + "　·　計分驗證或連線失敗，未計榜";
      });
    } else {
      $("result").textContent += window.Arcade?.player().token
        ? "　·　計分服務未連線，未計榜" : "　·　訪客不計榜";
    }
  }
  $("resume").textContent = "再玩一次";
}
// 難度設定：from 是開始秒數，gap 是障礙生成間隔（秒），fly 是翼龍機率。
const LEVELS = [
  { from: 0, name: "簡單", gap: [1.85, 2.15], fly: 0.16, color: "#81efac" },
  { from: 15, name: "普通", gap: [1.65, 1.95], fly: 0.2, color: "#ffe268" },
  { from: 30, name: "困難", gap: [1.45, 1.7], fly: 0.28, color: "#ffae59" },
  { from: 60, name: "極難", gap: [1.28, 1.48], fly: 0.36, color: "#ff8888" },
  { from: 90, name: "極限", gap: [1.16, 1.32], fly: 0.42, color: "#d3a1ff" },
];
const levelAt = (seconds) =>
  LEVELS.reduce((n, l, i) => (seconds >= l.from ? i : n), 0);
const speedAt = (seconds) => 430 + (715 - 430) * Math.min(1, seconds / 90);
let previousType = -1;
function drawLevel(p) {
  const n = levelAt(t),
    level = LEVELS[n];
  box(790, 16, 298, 51, ink, 0, level.color);
  text("LV." + (n + 1), 810, 51, 26, level.color);
  text((speedAt(t) * (active(p, "ice") ? 0.65 : 1) / 430).toFixed(2) + "x", 983, 51, 26, cream);
  c.font = "bold 20px system-ui";
  c.fillStyle = level.color;
  c.fillText(level.name, 901, 49);
  if (n > 0 && t - level.from < 1.45) {
    box(474, 80, 252, 42, ink, 0, level.color);
    text("LEVEL UP!", 531, 110, 26, level.color);
  }
}
// Log effective controls only. A buffered jump takes effect on the step after landing.
function logControls(p) {
  const duck = Boolean(p.motion || p.key), jump = p.v === 890;
  const revive = p.revived && !replay.revived;
  if (duck !== replay.duck || jump || revive) {
    replay.inputs.push(replay.frame * 8 + Number(duck) + 2 * jump + 4 * revive);
    replay.duck = duck;
    replay.revived = p.revived;
  }
  replay.frame++;
}
function takeBlock() {
  const inputs = replay.inputs;
  replay.inputs = [];
  return {frame: replay.frame, inputs};
}
function step(dt) {
  if (replay && !online?.dead) logControls(players[0]);
  const v = speedAt(t),
    k = mode === 1 ? 1 : 0.64;
  t += dt;
  d += v * dt;
  const curLevel = levelAt(t);
  if (curLevel > lastLevel) {
    lastLevel = curLevel;
    sfx?.levelUp();
  }
  const p0 = players[0];
  if (p0 && sfx) {
    sfx.setBgmState({
      speedRatio: v / 430,
      star: active(p0, "star"),
      ice: active(p0, "ice"),
    });
  }
  // Schedule by elapsed game time so both lanes see the first flyer at 5s.
  if (select[2].selectedIndex === 4) theme = Math.floor(t / 35) % 4;
  if (t + 1e-9 >= spawn) {
    const level = LEVELS[levelAt(t)];
    const ground = [0, 1, 3, 4, 5];
    // 高難度避免連續兩隻翼龍，讓跳躍與蹲下交替出現。
    const type =
      obstacleIndex < 2
        ? 0
        : obstacleIndex === 2 ? 2
        : previousType !== 2 && rand() < level.fly
          ? 2
          : ground[Math.floor(rand() * ground.length)];
    previousType = type;
    items.push({
      x: 1170,
      blocked: [],
      type,
      coins: [-1, 0, 1].map((j) => ({
        dx: j * 79,
        height: type === 2 ? 28 : 222 - 30 * j * j,
        taken: [],
      })),
    });
    const [min, max] = level.gap;
    obstacleIndex++;
    spawn += obstacleIndex <= 2 ? 2.5 : min + rand() * (max - min);
  }
  for (const item of items) item.x -= v * dt;
  const maxDelay = Math.max(0, ...players.map(p => p.alive || p.offer ? p.delay : 0));
  items = items.filter((item) => item.x + maxDelay > -150);
  players.forEach((p, j) => {
    if (p.offer && !p.remote && p.offer <= t) p.offer = 0;
    if (!p.alive && !p.offer) return;
    const drift = active(p, "ice") ? v * dt * 0.35 : 0;
    p.delay += drift;
    updateDrop(p, j, v * dt - drift);
    if (!p.alive) return;
    p.time += dt;
    const airborne = p.y > 0;
    p.v -= 2000 * dt;
    p.y = Math.max(0, p.y + p.v * dt);
    if (!p.y) {
      p.v = 0;
      if (airborne) {
        burst(p, "land");
        if (!p.remote) sfx?.land();
      }
      tryJump(p);
    }
    for (const item of items) {
      const dx = item.x + p.delay - 240;
      for (const q of item.coins) {
        if (
          !q.taken[j] &&
          ((active(p, "magnet") && Math.abs(dx + q.dx) < 260) ||
            (Math.abs(dx + q.dx) < 54 * k + 12 &&
             q.height >= p.y - 20 &&
             q.height <= p.y + (p.crouch() ? 74 : 157)))
        ) {
          q.taken[j] = true;
          const doubled = active(p, "double");
          if (!p.remote) {
            p.coins++;
            if (doubled) p.bonus++;
            sfx?.coin(doubled);
          }
          burst(p, doubled ? "double" : "coin", q.height);
        }
      }
      if (
        !p.remote && !item.blocked[j] &&
        Math.abs(dx) < k * 75 &&
        (item.type === 2
          ? !p.crouch() && p.y < 126
          : p.y < [82, 54, 0, 46, 61, 61][item.type])
      ) {
        if (p.shield || active(p, "star")) {
          item.blocked[j] = true;
          if (!active(p, "star")) {
            p.shield = false;
            burst(p, "shield_break");
            sfx?.shieldBreak();
          } else {
            burst(p, "star_smash");
          }
          continue;
        }
        p.alive = false;
        if (!p.revived && p.coins >= REVIVE_COST) {
          p.offer = t + 5;
          if (online) online.snapAt = -1;
        }
        burst(p, "hit");
        sfx?.hit();
        break;
      }
    }
  });
  if (replay && !online?.dead && replay.frame % 1000 === 0 && (players[0].alive || players[0].offer)) {
    if (online) send({type: "replay", ...takeBlock()});
    else saveSolo.submit({...takeBlock(), final: false});
  }
  if (online) report();
  if (players.every((p) => !p.alive && !p.offer)) end();
}

// ---------------------------------------------------------------------------
// Online race: four-digit invite code, same seed, you on top, rival below.
// ---------------------------------------------------------------------------
const room = $("room"),
  roomStatus = $("roomStatus"),
  roomCode = $("roomCode"),
  codeInput = $("codeInput");
function send(msg) {
  if (online?.socket.readyState === WebSocket.OPEN)
    online.socket.send(JSON.stringify(msg));
}
function roomSay(textValue, error = false) {
  roomStatus.textContent = textValue;
  roomStatus.classList.toggle("error", error);
}
function leave() {
  const old = online;
  online = null;
  rand = Math.random;
  if (old && old.socket.readyState <= 1) old.socket.close();
}
function prepareRace() {
  $("roomTitle").textContent = "雙人競賽";
  roomCode.hidden = true;
  roomSay("雙方準備後開始倒數");
  $("readyPanel").hidden = false;
  $("ready").disabled = false;
  $("selfState").textContent = "你 · 未準備";
  $("peerState").textContent = "對手 · 未準備";
  $("selfState").className = $("peerState").className = "";
}
$("ready").onclick = () => {
  $("ready").disabled = true;
  $("selfState").textContent = "你 ✓ 已準備";
  $("selfState").className = "confirmed";
  roomSay("等待對手準備…");
  send({ type: "ready" });
};
function openRoom(title, joining) {
  $("readyPanel").hidden = true;
  leave();
  $("roomTitle").textContent = title;
  roomCode.hidden = true;
  $("joinForm").hidden = !joining;
  $("menu").hidden = true;
  room.hidden = false;
}
function connect(first) {
  leave();
  const socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/dino",
  );
  online = { socket, peerDino: null };
  const me = online;
  socket.onopen = () => {
    send({...first, token: Arcade.player().token});
  };
  socket.onerror = () => {
    if (online === me) roomSay("連不上伺服器，請確認網路", true);
  };
  socket.onclose = () => {
    if (online !== me) return;
    if (state === "menu") roomSay("連線已中斷", true);
    else gone("連線中斷");
  };
  socket.onmessage = ({ data }) => {
    if (online !== me) return;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (msg.type === "room") {
      me.code = msg.code;
      roomCode.textContent = msg.code;
      roomCode.hidden = false;
      $("joinForm").hidden = true;
      roomSay(msg.seat === 0 ? "把邀請碼告訴朋友，等待對手加入…" : "已加入，準備開始…");
      if (msg.seat === 1) prepareRace();
    } else if (msg.type === "peer_joined") {
      prepareRace();
    } else if (msg.type === "peer_ready") {
      $("peerState").textContent = "對手 ✓ 已準備";
      $("peerState").className = "confirmed";
    } else if (msg.type === "error") {
      roomSay(msg.message, true);
      codeInput.select();
    } else if (msg.type === "start") {
      me.names = msg.names;
      me.countdownEnd = performance.now() + msg.countdown * 1000;
      send({ type: "profile", dino: select[0].selectedIndex });
      mode = 2;
      start(2, msg);
      state = "count";
      $("pause").hidden = true;
    } else if (msg.type === "invalid_race") {
      gone("對局驗證失敗，請重新整理");
    } else if (msg.type === "profile") {
      me.peerDino = Number(msg.dino) % dinos.length;
      if (players[1]) players[1].i = me.peerDino;
    } else if (msg.type === "input") {
      const p = players[1];
      if (msg.action === "fog" && state === "play" && players[0].alive) {
        players[0].until.fog = t + powers.fog[2];
        sfx?.powerup("fog");
      }
      if (!p || !p.alive) return;
      if (msg.action === "jump" && !p.y) p.v = 890;
      if (msg.action === "duck") p.motion = true;
      if (msg.action === "stand") p.motion = false;
    } else if (msg.type === "snap") {
      const p = players[1];
      if (!p) return;
      if (Number.isInteger(msg.bonus)) p.bonus = msg.bonus;
      if (Number.isFinite(msg.delay) && msg.delay >= 0 && msg.delay <= d) p.delay = msg.delay;
      if (msg.buff) {
        const {drop, pending, revived} = msg.buff;
        p.drop = drop && Object.hasOwn(powers, drop.key) && Number.isFinite(drop.x) ? drop : null;
        p.offer = pending > 0 ? t + Math.min(5, pending) : 0;
        p.alive = !p.offer;
        p.revived = revived === true;
        p.shield = msg.buff.shield === true;
        for (const key of ["ice", "star", "fog", "double", "magnet"]) {
          const left = msg.buff[key];
          p.until[key] = Number.isFinite(left) ? t + Math.min(left, powers[key][2]) : 0;
        }
      }
      if (typeof msg.coins === "number") p.coins = msg.coins;
      if (typeof msg.time === "number") p.time = msg.time;
      if (typeof msg.duck === "boolean") p.motion = msg.duck;
      // Snap only when the local guess drifted, to keep the jump arc smooth.
      if (typeof msg.y === "number" && Math.abs(msg.y - p.y) > 60) {
        p.y = msg.y;
        p.v = msg.v || 0;
      }
      if (msg.alive === false) {
        p.offer = 0;
        if (p.revived) p.coins -= REVIVE_COST;
        p.alive = false;
        burst(p, "hit");
      }
    } else if (msg.type === "over") {
      sfx?.stopBgm();
      const [mine, theirs] = msg.scores;
      high = Math.max(high, mine);
      try {
        localStorage.dinoPixel = high;
      } catch {}
      state = "over";
      $("dialog").hidden = false;
      $("title").textContent = mine === theirs ? "平手" : mine > theirs ? "你贏了！" : "對手獲勝";
      $("result").textContent = "你　" + mine + " 分　／　對手　" + theirs + " 分";
      let outcome = mine === theirs ? "draw" : mine > theirs ? "win" : "lose";
      if (msg.results) {
        podium(msg.results, players.map(p => p.name));
        const [a, b] = msg.results;
        const diff = a.ticks - b.ticks || a.coins - b.coins;
        outcome = diff === 0 ? "draw" : diff > 0 ? "win" : "lose";
      }
      sfx?.result(outcome);
      if (msg.record) $("result").textContent += "　·　" + Arcade.message(msg.record);
      $("resume").textContent = "再玩一次";
      $("resume").disabled = false;
    } else if (msg.type === "rematch_wait") {
      $("result").textContent = "對手想再玩一次！";
    } else if (msg.type === "peer_left") {
      gone("對手已離開");
    }
  };
}
function gone(reason) {
  sfx?.stopBgm();
  $("podium").hidden = true;
  leave();
  mode = 1;
  state = "over";
  $("pause").hidden = true;
  room.hidden = true;
  $("dialog").hidden = false;
  $("title").textContent = reason;
  $("result").textContent = "回選單後可以重新建立或加入房間";
  $("controls").textContent = controls;
  $("rules").textContent = rules;
  $("resume").textContent = "單人遊戲";
  $("resume").disabled = false;
}
function rematch() {
  send({ type: "rematch" });
  $("resume").disabled = true;
  $("resume").textContent = "等待對手…";
}
// Send your runner's state: each change of crouch, plus a snapshot every 100 ms.
function report() {
  const p = players[0];
  if (!p) return;
  const duck = p.crouch();
  if (duck !== online.duck) {
    online.duck = duck;
    send({ type: "input", action: duck ? "duck" : "stand" });
  }
  if (!p.alive && !p.offer && !online.dead) {
    online.dead = true;
    send({ type: "dead", ...takeBlock() });
    return;
  }
  if ((p.alive || p.offer) && t - (online.snapAt ?? -1) >= 0.1) {
    online.snapAt = t;
    const buff = {shield: p.shield, drop: p.drop, revived: p.revived,
      pending: Math.max(0, p.offer - t)};
    for (const key of Object.keys(p.until)) {
      if (active(p, key)) buff[key] = p.until[key] - t;
    }
    send({ type: "snap", y: p.y, v: p.v, duck, alive: true, coins: p.coins,
      bonus: p.bonus, time: p.time, delay: p.delay, buff });
  }
}
function countdown(now) {
  const left = (online?.countdownEnd ?? now) - now;
  if (left <= 0) {
    state = "play";
    online.duck = online.dead = undefined;
    online.snapAt = undefined;
    sfx?.countdown(true);
    sfx?.startBgm();
    return;
  }
  const num = Math.ceil(left / 1000);
  if (num !== lastCountNum) {
    lastCountNum = num;
    sfx?.countdown(false);
  }
  box(500, 270, 200, 120, ink, 0, gold, 4);
  text(String(num), 568, 365, 130, gold);
  box(470, 404, 260, 50, ink, 0, gold, 4);
  text("金框是你", 520, 440, 30, gold);
}
$("host").onclick = () => {
  openRoom("建立房間", false);
  roomSay("建立中…");
  connect({ type: "create" });
};
$("join").onclick = () => {
  openRoom("加入房間", true);
  roomSay("輸入朋友給你的 4 位數邀請碼");
  codeInput.value = "";
  codeInput.focus();
};
codeInput.oninput = () => {
  codeInput.value = codeInput.value.replace(/\D/g, "").slice(0, 4);
};
$("joinForm").onsubmit = (e) => {
  e.preventDefault();
  if (!/^\d{4}$/.test(codeInput.value)) return roomSay("邀請碼是 4 位數字", true);
  roomSay("連線中…");
  connect({ type: "join", code: codeInput.value });
};
$("roomCancel").onclick = () => {
  leave();
  room.hidden = true;
  $("menu").hidden = false;
};
addEventListener("pagehide", leave);
let last = performance.now();
function frame(now) {
  let dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (state !== "pause") clock += dt;
  if (state === "menu") d += dt * 36;
  leaveStep(dt);
  if (state === "play") remainder += dt;
  while (state === "play" && remainder >= 0.01) {
    step(0.01);
    remainder -= 0.01;
  }
  for (let j = 0; j < mode; j++) lane(j);
  if (state === "count") countdown(now);
  leaveBanner();
  reviveButtons();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
