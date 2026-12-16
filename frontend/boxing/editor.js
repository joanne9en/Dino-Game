import { createFace, expression, portrait } from "./art.js";
import { restoreFace } from "./portrait.js";

const $ = (id) => document.getElementById(id);
const pad = $("pad");
const brush = pad.getContext("2d");
const palette = [
  "#190f2a",
  "#fff8dc",
  "#ff465d",
  "#ff9b2e",
  "#ffe051",
  "#51db83",
  "#2771ff",
  "#ab65fa",
  "#fa80bf",
];
const history = [];
let color;
let last;
export const myFace = createFace();
expression(myFace);
const {token} = Arcade.player();
const guestKey = "boxing-guest-v2";
let profile = { character: "KAI", cpu: "JIM" };
let legacy;
try {
  legacy = JSON.parse(localStorage.getItem("boxing-profile"));
  if (legacy) {
    profile.character = legacy.character ?? "KAI";
    profile.cpu = legacy.cpu ?? "JIM";
    $("legacy").hidden = !legacy.png;
  }
} catch {}
try {
  const saved = token ? await Arcade.api("me/boxer") : JSON.parse(localStorage.getItem(guestKey));
  if (saved) {
    restoreFace(myFace, saved.rgba);
    profile = saved;
  }
} catch {
  $("save-status").textContent = "未能載入角色，請重新整理後再試。";
}

function preview() {
  portrait($("preview"), pad, $("character").value, true);
}

function select(button, value) {
  color = value;
  document
    .querySelectorAll("#studio .active")
    .forEach((item) => item.classList.remove("active"));
  button.classList.add("active");
}
for (const value of palette) {
  const button = document.createElement("button");
  button.style.background = value;
  button.ariaLabel = value;
  button.onclick = () => select(button, value);
  $("colors").append(button);
}
$("erase").onclick = () => select($("erase"), null);
$("character").onchange = preview;
$("cpu").innerHTML = $("character").innerHTML;
$("legacy").onclick = async () => {
  const image = new Image();
  if (!legacy.png?.startsWith("data:image/png;base64,")) return;
  image.src = legacy.png;
  try {
    await image.decode();
    remember();
    brush.clearRect(0, 0, 32, 32);
    brush.drawImage(image, 0, 0, 32, 32);
    preview();
  } catch {
    $("save-status").textContent = "無法載入舊畫作";
  }
};

function remember() {
  history.push(brush.getImageData(0, 0, 32, 32));
  if (history.length > 40) history.shift();
}
function paint(event) {
  if (!pad.hasPointerCapture(event.pointerId)) return;
  const rect = pad.getBoundingClientRect();
  const x = Math.floor(((event.clientX - rect.left) * 32) / rect.width);
  const y = Math.floor(((event.clientY - rect.top) * 32) / rect.height);
  const [fromX, fromY] = last ?? [x, y];
  const steps = Math.max(1, Math.abs(x - fromX), Math.abs(y - fromY));
  for (let i = 1; i <= steps; i++) {
    const px = Math.round(fromX + ((x - fromX) * i) / steps);
    const py = Math.round(fromY + ((y - fromY) * i) / steps);
    if (color) {
      brush.fillStyle = color;
      brush.fillRect(px, py, 2, 2);
    } else brush.clearRect(px, py, 3, 3);
  }
  last = [x, y];
  preview();
}
pad.onpointerdown = (event) => {
  remember();
  last = null;
  pad.setPointerCapture(event.pointerId);
  paint(event);
};
pad.onpointermove = paint;
$("undo").onclick = () => {
  if (history.length) brush.putImageData(history.pop(), 0, 0);
  preview();
};
$("clear").onclick = () => {
  remember();
  brush.clearRect(0, 0, 32, 32);
  preview();
};
$("random").onclick = () => {
  remember();
  expression(pad, Math.floor(Math.random() * 4));
  preview();
};

export function editor(update) {
  update(profile);
  if (!token) $("studio-note").textContent = "訪客的畫作只保留在這個瀏覽器。到大廳設定暱稱就能存入資料庫。";
  $("cancel-edit").onclick = () => $("studio").close();
  $("edit").onclick = () => {
    history.length = 0;
    $("character").value = profile.character;
    $("cpu").value = profile.cpu ?? "JIM";
    $("colors").firstChild.click();
    brush.clearRect(0, 0, 32, 32);
    brush.drawImage(myFace, 0, 0);
    preview();
    $("studio").showModal();
  };
  $("save").onclick = async () => {
    if (token !== Arcade.player().token) {
      $("save-status").textContent = "玩家已變更，請重新整理頁面。";
      return;
    }
    const pixels = brush.getImageData(0, 0, 32, 32);
    const next = {
      character: $("character").value,
      cpu: $("cpu").value,
      rgba: btoa(String.fromCharCode(...pixels.data)),
    };
    $("studio").inert = true;
    $("studio").oncancel = e => e.preventDefault();
    $("save-status").textContent = "儲存中…";
    try {
      if (token) await Arcade.api("me/boxer", "PUT", next, token);
      else localStorage.setItem(guestKey, JSON.stringify(next));
    } catch (e) {
      $("save-status").textContent = "儲存失敗，請重試。" + (token ? e.message : "");
      return;
    } finally {
      $("studio").inert = false;
      $("studio").oncancel = null;
    }
    $("save-status").textContent = "";
    myFace.getContext("2d").putImageData(pixels, 0, 0);
    profile = next;
    update(profile);
    $("studio").close();
  };
}
