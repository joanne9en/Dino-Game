import { LocalMatch, advancePunch } from "./match.js";
import { RemoteMatch } from "./network.js";
import { draw, createFace, expression, portrait } from "./art.js";
import { myFace, editor } from "./editor.js";
import { camera } from "./camera.js";
import { online } from "./online.js";

const $ = (id) => document.getElementById(id);
const ctx = $("scene").getContext("2d");
const meters = document.querySelectorAll("meter");
const guardState = $("guard-state");
const opponentFace = createFace();
let pendingFace;
let phase = "home",
  profile,
  match = new LocalMatch(receive),
  rival;
let audio,
  muted = false,
  countdown = 0,
  elapsed = 0,
  fall = 0,
  intro = 0,
  messageTime = 0;
let connection = null;
const remote = () => match instanceof RemoteMatch;
let motionGuard = false,
  keyboardGuard = false,
  pointerGuard = false;

function beep(frequency, duration = 0.09) {
  if (!audio || muted) return;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.type = "triangle";
  tone.frequency.value = frequency;
  tone.connect(volume).connect(audio.destination);
  volume.gain.setValueAtTime(0.24, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + duration);
  tone.start();
  tone.stop(audio.currentTime + duration);
}

function cue(text, seconds, banner = false) {
  const element = $("cue");
  element.textContent = text;
  // Restart the pop-in animation for each banner.
  element.classList.remove("banner");
  if (banner) {
    void element.offsetWidth;
    element.classList.add("banner");
  }
  messageTime = seconds;
}

// The player's preview throws one punch before switching to the CPU round.
const INTRO_SWINGS = [[0.4, "PUNCH_L"]];
const INTRO_WINDUP = 0.3;
const INTRO_BANNER = 0.95;
const INTRO_END = 2.05;

function leaveHome() {
  if (phase !== "home") return;
  audio ??= new AudioContext();
  audio.resume();
  phase = "leaving";
  intro = 0;
  $("home").classList.add("leaving");
  $("cue").classList.add("side");
}

function playIntro(dt) {
  const before = intro;
  intro += dt;
  const cpu = match.state.players[1];
  advancePunch(cpu, dt);
  for (const [time, action] of INTRO_SWINGS) {
    const windup = time - INTRO_WINDUP;
    if (intro >= windup && intro < time) cpu.windup = Math.min(0.5, time - intro);
    if (before < time && intro >= time) {
      cpu.windup = 0;
      cpu.punch = { action, elapsed: 0 };
      beep(150, 0.12);
    }
  }
  if (before < INTRO_BANNER && intro >= INTRO_BANNER) {
    cue("對戰開始！", INTRO_END - INTRO_BANNER, true);
    beep(760, 0.4);
  }
  if (intro >= INTRO_END) {
    $("home").classList.remove("leaving");
    $("cue").classList.remove("banner", "side");
    startMatch();
  }
}

function showRival(character) {
  rival = character;
  $("rival").textContent = remote() ? connection.names?.[1] || rival : rival + " · CPU";
  portrait($("other"), opponentFace, rival);
}

function resetPortraits() {
  pendingFace = null;
  expression(opponentFace);
  const name = connection?.names?.[0] || Arcade.player().name || profile.character;
  $("name").textContent = $("nickname").textContent = name;
  portrait($("avatar"), myFace, profile.character);
  portrait($("mine"), myFace, profile.character);
  showRival(remote() ? "JIM" : profile.cpu ?? "JIM");
}

// The peer's drawing belongs on their fighter and their side of the HUD.
function receiveFace(png) {
  if (typeof png !== "string" || !png.startsWith("data:image/png;base64,")) return;
  const image = new Image();
  pendingFace = image;
  image.onload = () => {
    if (pendingFace !== image || image.width !== 32 || image.height !== 32) return;
    const front = opponentFace.getContext("2d");
    front.clearRect(0, 0, 32, 32);
    front.drawImage(image, 0, 0);
    portrait($("other"), opponentFace, rival);
  };
  image.src = png;
}

function receive(event) {
  if (event.type === "face_texture") return receiveFace(event.png);
  if (event.type === "character") {
    if (Array.from($("character").options).some(option => option.value === event.character)) {
      showRival(event.character);
    }
    return;
  }
  if (event.type === "rematch_wait") {
    $("stats").textContent = "對手想再戰一場！";
    return;
  }
  if (event.type === "disconnect" || event.type === "peer_left") {
    pendingFace = null;
    phase = "result";
    // Detach first so closing the socket does not report a second disconnect.
    match.dispose?.();
    connection?.socket.close();
    $("pause").hidden = true;
    $("finish").hidden = false;
    $("again").disabled = false;
    $("result").textContent = event.type === "peer_left" ? "對手已離開" : "連線中斷";
    $("stats").textContent = "";
    $("again").textContent = "切換單機對練";
    cue("", 0);
    return;
  }
  if (event.type === "hit") {
    beep(event.blocked ? 430 : 112);
    cue(event.blocked ? "BLOCK!" : "", 0.29);
  }
  if (event.type === "game_over") {
    phase = "ending";
    for (const player of event.state.players) {
      player.hurt = player.block = player.windup = 0;
    }
    $("pause").hidden = true;
    const [me, cpu] = event.state.players;
    cue(!cpu.hp || !me.hp ? "K.O.!" : "TIME!", 1.2);
    beep(790, 0.8);
    $("result").textContent =
      me.hp === cpu.hp ? "DRAW" : me.hp > cpu.hp ? "VICTORY!" : "DEFEAT";
    $("stats").textContent =
      "HP " +
      me.hp +
      "：" +
      cpu.hp +
      "　出拳 " +
      me.thrown +
      "　命中 " +
      me.landed +
      "　格擋 " +
      me.blocks + (event.record ? "　·　" + Arcade.message(event.record) : "");
  }
}

editor((value) => {
  profile = value;
  resetPortraits();
});

function send(action) {
  if (phase === "fight") match.send({ type: "action", action });
}

function updateGuard() {
  const held = motionGuard || keyboardGuard || pointerGuard;
  if (held && match.state.players[0].exhausted) return;
  if (held !== match.state.players[0].guard) send(held ? "GUARD" : "IDLE");
  if (!held && match.state.players[0].exhausted) send("IDLE");
}

const stopCamera = camera(
  (action) => {
    updateGuard();
    send(action);
  },
  (held) => {
    motionGuard = held;
    updateGuard();
  },
  (enabled) => {
    // Register after the tracker so its latest pose is visible this frame.
    if (enabled) {
      cancelAnimationFrame(renderId);
      renderId = requestAnimationFrame(render);
    }
    $("mode").textContent = enabled ? "● 體感已啟用" : "鍵盤模式";
    $("motion").textContent = enabled ? "關閉體感" : "體感設定";
    $("motion").onclick = enabled ? stopCamera : openCamera;
  },
  () => remote() ? match.nextPunchAt : undefined,
);
const openCamera = $("motion").onclick;

// The future room screen can call startMatch with the connected socket
// and the server's initial snapshot. A local round needs neither.
export function startMatch(link) {
  audio ??= new AudioContext();
  audio.resume();
  match.dispose?.();
  if (connection && connection.socket !== link?.socket) connection.socket.close();
  connection = link ?? null;
  match = connection
    ? new RemoteMatch(connection.socket, connection.state, receive)
    : new LocalMatch(receive);
  resetPortraits();
  if (remote()) {
    match.send({ type: "character", character: profile.character });
    match.send({ type: "face_texture", png: myFace.toDataURL() });
  }
  $("home").hidden = true;
  $("finish").hidden = true;
  $("hud").hidden = false;
  $("identity").hidden = true;
  // An online round keeps running on the server, so it cannot be paused.
  $("pause").hidden = remote();
  $("pause").textContent = "暫停";
  $("cue").classList.remove("banner", "side");
  $("again").textContent = "再戰一場";
  $("again").disabled = false;
  phase = "countdown";
  countdown = 3;
  fall = 0;
  cue("3", 1);
  beep(380);
}

function pause() {
  if (remote() || (phase !== "fight" && phase !== "countdown")) return;
  phase = "paused";
  keyboardGuard = pointerGuard = false;
  $("pause").hidden = true;
  $("finish").hidden = false;
  $("again").textContent = "繼續對練";
  $("result").textContent = "PAUSE";
  $("stats").textContent = "";
  cue("", 0);
}

$("start").onclick = leaveHome;
online((link) => startMatch(link));
$("pause").onclick = pause;
$("again").onclick = () => {
  if (remote() && connection?.socket.readyState === WebSocket.OPEN) {
    // The server starts the next round once both players ask for it.
    match.send({ type: "rematch" });
    $("again").disabled = true;
    $("again").textContent = "等待對手…";
    return;
  }
  if (phase !== "paused") return startMatch();
  phase = "countdown";
  countdown = 3;
  $("finish").hidden = true;
  $("pause").hidden = false;
  cue("3", 1);
};
$("back").onclick = () => {
  phase = "home";
  match.dispose?.();
  connection?.socket.close();
  connection = null;
  $("again").disabled = false;
  match = new LocalMatch(receive);
  resetPortraits();
  $("finish").hidden = true;
  $("home").hidden = false;
  $("hud").hidden = true;
  $("identity").hidden = false;
  cue("", 0);
};
$("sound").onclick = () => {
  muted = !muted;
  $("sound").textContent = muted ? "音效 關" : "音效 開";
};
$("hud").hidden = true;

function press(key) {
  updateGuard();
  if (key === "a") send("PUNCH_L");
  if (key === "d") send("PUNCH_R");
}
window.addEventListener("keydown", (event) => {
  if (
    event.repeat ||
    event.metaKey ||
    event.ctrlKey ||
    document.querySelector("dialog[open]")
  )
    return;
  const key = event.key.toLowerCase();
  if (key === "escape") pause();
  if (key === "s") keyboardGuard = true;
  press(key);
});
window.addEventListener("keyup", (event) => {
  if (event.key.toLowerCase() === "s") {
    keyboardGuard = false;
    updateGuard();
  }
});
window.addEventListener("blur", () => {
  keyboardGuard = pointerGuard = false;
  pause();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause();
});
for (const button of document.querySelectorAll("[data-key]")) {
  button.onpointerdown = (event) => {
    button.setPointerCapture(event.pointerId);
    if (button.dataset.key === "s") pointerGuard = true;
    press(button.dataset.key);
  };
  button.onlostpointercapture = () => {
    if (button.dataset.key === "s") {
      pointerGuard = false;
      updateGuard();
    }
  };
}

function advance(dt) {
  if (phase === "paused" || phase === "result") return;
  elapsed += dt;
  if (messageTime > 0 && (messageTime -= dt) <= 0) $("cue").textContent = "";
  if (phase === "leaving") {
    playIntro(dt);
  } else if (phase === "countdown") {
    const before = Math.ceil(countdown);
    countdown -= dt;
    if (countdown <= 0) {
      phase = "fight";
      cue("FIGHT!", 0.5);
      beep(760, 0.4);
    } else if (Math.ceil(countdown) !== before) {
      cue(String(Math.ceil(countdown)), 1);
      beep(380);
    }
  } else if (phase === "fight") {
    updateGuard();
    match.tick(dt);
    if (match.state.players[1].windup && messageTime <= 0) cue("!", 0.22);
  } else if (phase === "ending") {
    // Finish the final swing visually after the scoring clock has stopped.
    for (const player of match.state.players) advancePunch(player, dt);
    fall = Math.min(1, fall + dt * 1.35);
    if (messageTime <= 0) {
      phase = "result";
      $("finish").hidden = false;
    }
  }
}

let previous = performance.now();
function render(now) {
  let delta = Math.min(0.5, (now - previous) / 1000);
  previous = now;
  while (delta > 0) {
    const step = Math.min(delta, 1 / 60);
    advance(step);
    delta -= step;
  }
  const state = match.state;
  const me = state.players[0];
  const label = phase !== "fight" ? "" :
    me.guard ? "格擋中" : me.exhausted ? "體力耗盡，放下雙手" : "";
  if (guardState.textContent !== label) {
    guardState.textContent = label;
    guardState.hidden = !label;
    guardState.classList.toggle("tired", me.exhausted);
  }
  $("clock").textContent = String(Math.ceil(state.remaining)).padStart(2, "0");
  state.players.forEach((player, index) => {
    meters[index * 2].value = player.hp;
    meters[index * 2 + 1].value = player.stamina;
  });
  const home = phase === "home" || phase === "leaving";
  draw(ctx, state, home ? myFace : opponentFace, elapsed, home, fall,
    home ? profile.character : rival);
  renderId = requestAnimationFrame(render);
}
// Report first-frame failures to the loader before exposing the menu.
let renderId;
render(previous);
