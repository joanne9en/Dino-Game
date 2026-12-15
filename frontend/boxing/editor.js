import { createFace, expression, portrait } from "./art.js";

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
export const opponentFace = createFace();
expression(opponentFace);
let profile = { character: "KAI", cpu: "JIM" };
try {
  const saved = JSON.parse(localStorage.getItem("boxing-profile"));
  if (saved) {
    const image = new Image();
    image.src = saved.png;
    await image.decode();
    const ctx = opponentFace.getContext("2d");
    ctx.clearRect(0, 0, 32, 32);
    ctx.drawImage(image, 0, 0);
    profile = saved;
  }
} catch {
  /* Storage is optional in private browsing. */
}

function preview() {
  portrait($("preview"), pad, $("cpu").value, true);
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
$("cpu").onchange = preview;
$("cpu").innerHTML = $("character").innerHTML;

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
  $("edit").onclick = () => {
    history.length = 0;
    $("character").value = profile.character;
    $("cpu").value = profile.cpu ?? "JIM";
    $("colors").firstChild.click();
    brush.clearRect(0, 0, 32, 32);
    brush.drawImage(opponentFace, 0, 0);
    preview();
    $("studio").showModal();
  };
  $("save").onclick = () => {
    const ctx = opponentFace.getContext("2d");
    ctx.clearRect(0, 0, 32, 32);
    ctx.drawImage(pad, 0, 0);
    profile = {
      character: $("character").value,
      cpu: $("cpu").value,
      png: opponentFace.toDataURL(),
    };
    try {
      localStorage.setItem("boxing-profile", JSON.stringify(profile));
    } catch {}
    update(profile);
    $("studio").close();
  };
}
