// Shared by the boxing HUD, rankings and match history. No arena or glove assets.
export async function loadSprite(file) {
  const url = new URL(file, import.meta.url);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    // Retry a failed download or decode without reusing a broken cache entry.
    url.searchParams.set("retry", Date.now());
    image.src = url;
    await image.decode();
  }
  return image;
}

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

export function restoreFace(canvas, rgba) {
  const pixels = Uint8ClampedArray.from(atob(rgba), c => c.charCodeAt(0));
  canvas.getContext("2d").putImageData(new ImageData(pixels, 32, 32), 0, 0);
}

const heads = new Map();
export const [boxer] = await Promise.all([
  loadSprite("jim.png"),
  ...["NOVA", "REX", "YUKI", "ZED"].map(async name => {
    try {
      heads.set(name, await loadSprite(name + ".svg"));
    } catch (error) {
      // An optional skin must not prevent the other players from entering the game.
      console.warn("Using default head for " + name, error);
    }
  }),
]);

export function drawHead(ctx, name) {
  if (name === "JIM") return;
  if (heads.has(name)) {
    ctx.clearRect(390, 0, 420, 410);
    ctx.drawImage(heads.get(name), 333, 4, 534, 434);
  } else {
    ctx.fillStyle = name === "KAI" ? "#235cff" : "#ff9c29";
    ctx.fillRect(451, 123, 296, 40);
    ctx.fillStyle = "#fff1be";
    ctx.fillRect(570, 129, 60, 26);
  }
}

export function drawFace(ctx, face) {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(face, 494, 170, 212, 212);
}

export function portrait(canvas, face, name) {
  canvas.width = canvas.height = 120;
  const ctx = canvas.getContext("2d");
  ctx.translate(60, 0);
  ctx.scale(0.28, 0.28);
  ctx.translate(-600, 0);
  ctx.drawImage(boxer, 0, 0);
  drawHead(ctx, name);
  drawFace(ctx, face);
}
