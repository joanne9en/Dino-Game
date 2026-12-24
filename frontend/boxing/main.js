import { LocalMatch, advancePunch } from "./match.js";
import { RemoteMatch } from "./network.js";
import { draw, createFace, expression, portrait } from "./art.js";
import { myFace, editor } from "./editor.js";
import { camera } from "./camera.js";
import { online } from "./online.js";
import { BoxingSfx } from "./sfx.js";
import { JujutsuMatch, JUJUTSU_ROSTER, JJK_INTRO_DURATION, drawJujutsuPortrait } from "./jujutsu.js";

const $ = (id) => document.getElementById(id);
const ctx = $("scene").getContext("2d");
const hpMeters = [
  document.querySelector("#hud div:first-child meter:nth-of-type(1)"),
  document.querySelector("#hud div:last-child meter:nth-of-type(1)"),
];
const staMeters = [
  document.querySelector("#hud div:first-child meter:nth-of-type(2)"),
  document.querySelector("#hud div:last-child meter:nth-of-type(2)"),
];
const energyMeters = [
  document.querySelector("#hud div:first-child meter.energy"),
  document.querySelector("#hud div:last-child meter.energy"),
];
const guardState = $("guard-state");
const domainBtn = $("domain-btn");
const quoteEl = $("quote");
const opponentFace = createFace();
let pendingFace;
let phase = "home",
  profile,
  match = new LocalMatch(receive),
  rival;
let countdown = 0,
  elapsed = 0,
  fall = 0,
  intro = 0,
  messageTime = 0;
let connection = null;
let jujutsuSide = "GOJO";
let jjkIntro = 0;
let jjkIntroCues = { slash: false, land: false, clash: false };
let prevPunch = [null, null];
let prevExhausted = false;
let prevWindup = 0;
let prevAwakened = [false, false];

const remote = () => match instanceof RemoteMatch;
const isJujutsu = () => match instanceof JujutsuMatch;
let motionGuard = false,
  keyboardGuard = false,
  pointerGuard = false;

function syncSoundButton() {
  $("sound").textContent = BoxingSfx.isMuted() ? "音效 關" : "音效 開";
}
syncSoundButton();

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
  BoxingSfx.unlock();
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
      BoxingSfx.whoosh(action);
    }
  }
  if (before < INTRO_BANNER && intro >= INTRO_BANNER) {
    cue("對戰開始！", INTRO_END - INTRO_BANNER, true);
    BoxingSfx.bell(1);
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

function resetSpecialUI(active) {
  const maxHp = active ? 150 : 100;
  hpMeters.forEach((m) => (m.max = maxHp));
  energyMeters.forEach((m) => {
    m.hidden = !active;
    m.value = 0;
  });
  domainBtn.hidden = true;
  quoteEl.hidden = true;
  quoteEl.textContent = "";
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
    if (event.blocked) {
      BoxingSfx.block();
      cue("BLOCK!", 0.29);
    } else {
      BoxingSfx.hit(event.attacker === 0, false);
    }
    return;
  }
  if (event.type === "black_flash") {
    BoxingSfx.blackFlash();
    return;
  }
  if (event.type === "domain_warn") {
    BoxingSfx.domainWarn();
    return;
  }
  if (event.type === "domain") {
    BoxingSfx.domainExpand(event.who);
    return;
  }
  if (event.type === "hollow_purple") {
    BoxingSfx.hollowPurple();
    return;
  }
  if (event.type === "slash") {
    BoxingSfx.slash();
    return;
  }
  if (event.type === "game_over") {
    phase = "ending";
    for (const player of event.state.players) {
      player.hurt = player.block = player.windup = 0;
    }
    $("pause").hidden = true;
    domainBtn.hidden = true;
    const [me, cpu] = event.state.players;
    const isKo = !cpu.hp || !me.hp;
    cue(isKo ? "K.O.!" : "TIME!", 1.35);
    if (isJujutsu()) BoxingSfx.pauseTrack();
    if (isKo) BoxingSfx.ko();
    else BoxingSfx.bell(2);

    const outcome = me.hp === cpu.hp ? "draw" : me.hp > cpu.hp ? "win" : "lose";
    setTimeout(() => {
      if (phase === "ending" || phase === "result") {
        if (outcome === "win") BoxingSfx.victory();
        else if (outcome === "lose") BoxingSfx.defeat();
        else BoxingSfx.draw();
      }
    }, 520);

    $("result").textContent =
      outcome === "draw" ? "DRAW" : outcome === "win" ? "VICTORY!" : "DEFEAT";

    if (isJujutsu()) {
      let winLine = "「最強之戰，不分勝負！」";
      if (outcome !== "draw") {
        const winnerWho = outcome === "win" ? me.who : cpu.who;
        winLine = JUJUTSU_ROSTER[winnerWho].winQuote;
      }
      quoteEl.textContent = winLine;
      quoteEl.hidden = false;
    } else {
      quoteEl.hidden = true;
    }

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

function resetAudioTrackers() {
  prevPunch = [null, null];
  prevExhausted = false;
  prevWindup = 0;
  prevAwakened = [false, false];
}

// The future room screen can call startMatch with the connected socket
// and the server's initial snapshot. A local round needs neither.
export function startMatch(link) {
  BoxingSfx.unlock();
  BoxingSfx.stopTrack();
  match.dispose?.();
  if (connection && connection.socket !== link?.socket) connection.socket.close();
  connection = link ?? null;
  match = connection
    ? new RemoteMatch(connection.socket, connection.state, receive)
    : new LocalMatch(receive);
  resetSpecialUI(false);
  resetPortraits();
  resetAudioTrackers();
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
  BoxingSfx.countdown();
}

function startJujutsu(side) {
  jujutsuSide = side === "SUKUNA" ? "SUKUNA" : "GOJO";
  BoxingSfx.unlock();
  match.dispose?.();
  if (connection) {
    connection.socket.close();
    connection = null;
  }
  match = new JujutsuMatch(jujutsuSide, receive);
  resetSpecialUI(true);
  resetAudioTrackers();

  const myInfo = JUJUTSU_ROSTER[jujutsuSide];
  const cpuInfo = JUJUTSU_ROSTER[jujutsuSide === "GOJO" ? "SUKUNA" : "GOJO"];
  $("name").textContent = `${myInfo.name} · ${myInfo.title}`;
  $("rival").textContent = `${cpuInfo.name} · ${cpuInfo.title}`;
  drawJujutsuPortrait($("mine"), myInfo.id, false);
  drawJujutsuPortrait($("other"), cpuInfo.id, false);

  $("home").hidden = true;
  $("finish").hidden = true;
  $("hud").hidden = true;
  $("identity").hidden = true;
  $("pause").hidden = false;
  $("pause").textContent = "暫停";
  $("cue").classList.remove("banner", "side");
  $("again").textContent = "再戰一場";
  $("again").disabled = false;

  // Start user's custom 12/24 BGM track + JJK anime entrance animation!
  BoxingSfx.playTrack(true);
  BoxingSfx.curtainDrop();
  phase = "jjk_intro";
  jjkIntro = 0;
  jjkIntroCues = { slash: false, land: false, clash: false };
  fall = 0;
  cue("", 0);
}

function pause() {
  if (remote() || (phase !== "fight" && phase !== "countdown" && phase !== "jjk_intro")) return;
  phase = "paused";
  keyboardGuard = pointerGuard = false;
  if (isJujutsu()) BoxingSfx.pauseTrack();
  domainBtn.hidden = true;
  $("pause").hidden = true;
  $("finish").hidden = false;
  quoteEl.hidden = true;
  $("again").textContent = isJujutsu() ? "繼續決戰" : "繼續對練";
  $("result").textContent = "PAUSE";
  $("stats").textContent = "";
  cue("", 0);
}

// 12/24 Jujutsu modal picker.
const jujutsuDialog = $("jujutsu-dialog");
$("jujutsu").onclick = () => {
  BoxingSfx.unlock();
  drawJujutsuPortrait($("pick-gojo"), "GOJO", true);
  drawJujutsuPortrait($("pick-sukuna"), "SUKUNA", false);
  jujutsuDialog.showModal();
};
$("pick-gojo-btn").onclick = () => {
  jujutsuDialog.close();
  startJujutsu("GOJO");
};
$("pick-sukuna-btn").onclick = () => {
  jujutsuDialog.close();
  startJujutsu("SUKUNA");
};
$("jujutsu-cancel").onclick = () => jujutsuDialog.close();

domainBtn.onclick = () => {
  if (phase === "fight" && isJujutsu()) match.send({ type: "domain" });
};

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
  if (phase !== "paused") {
    return isJujutsu() ? startJujutsu(jujutsuSide) : startMatch();
  }
  phase = "countdown";
  countdown = 3;
  $("finish").hidden = true;
  $("hud").hidden = false;
  $("pause").hidden = false;
  if (isJujutsu()) BoxingSfx.playTrack(false);
  cue("3", 1);
  BoxingSfx.countdown();
};
$("back").onclick = () => {
  phase = "home";
  BoxingSfx.stopTrack();
  match.dispose?.();
  connection?.socket.close();
  connection = null;
  $("again").disabled = false;
  match = new LocalMatch(receive);
  resetSpecialUI(false);
  resetPortraits();
  resetAudioTrackers();
  $("finish").hidden = true;
  $("home").hidden = false;
  $("hud").hidden = true;
  $("identity").hidden = false;
  cue("", 0);
};
$("sound").onclick = () => {
  BoxingSfx.toggleMute();
  syncSoundButton();
};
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
$("hud").hidden = true;

function press(key) {
  updateGuard();
  if (key === "a") send("PUNCH_L");
  if (key === "d") send("PUNCH_R");
  if (key === " " && phase === "fight" && isJujutsu()) {
    match.send({ type: "domain" });
  }
}
window.addEventListener("keydown", (event) => {
  if (
    event.repeat ||
    event.metaKey ||
    event.ctrlKey ||
    document.querySelector("dialog[open]")
  )
    return;
  if (event.code === "Space" && phase === "fight" && isJujutsu()) {
    event.preventDefault();
    match.send({ type: "domain" });
    return;
  }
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
  } else if (phase === "jjk_intro") {
    jjkIntro += dt;
    const cpuWho = match.state.players[1].who;
    if (!jjkIntroCues.slash && jjkIntro >= 1.18) {
      jjkIntroCues.slash = true;
      if (cpuWho === "SUKUNA") BoxingSfx.slash();
      else BoxingSfx.warpIn();
    }
    if (!jjkIntroCues.land && jjkIntro >= 1.5) {
      jjkIntroCues.land = true;
      if (cpuWho === "SUKUNA") BoxingSfx.hit(false, true);
    }
    if (!jjkIntroCues.clash && jjkIntro >= 2.55) {
      jjkIntroCues.clash = true;
      BoxingSfx.bell(1);
    }
    if (jjkIntro >= JJK_INTRO_DURATION) {
      phase = "fight";
      $("hud").hidden = false;
    }
  } else if (phase === "countdown") {
    const before = Math.ceil(countdown);
    countdown -= dt;
    if (countdown <= 0) {
      phase = "fight";
      if (isJujutsu()) {
        cue(JUJUTSU_ROSTER[jujutsuSide].introQuote, 1.0, true);
      } else {
        cue("FIGHT!", 0.55);
      }
      BoxingSfx.bell(1);
    } else if (Math.ceil(countdown) !== before) {
      cue(String(Math.ceil(countdown)), 1);
      BoxingSfx.countdown();
    }
  } else if (phase === "fight") {
    updateGuard();
    match.tick(dt);
    const [me, cpu] = match.state.players;
    // Detect new punch launches for whoosh SFX across all modes (local, remote, Jujutsu).
    match.state.players.forEach((p, idx) => {
      if (p.punch && p.punch !== prevPunch[idx] && p.punch.elapsed < 0.08) {
        BoxingSfx.whoosh(p.punch.action);
      }
      prevPunch[idx] = p.punch;
    });
    if (me.exhausted && !prevExhausted) BoxingSfx.exhausted();
    prevExhausted = Boolean(me.exhausted);
    if (cpu.windup > 0 && prevWindup <= 0) BoxingSfx.windup();
    prevWindup = cpu.windup;

    if (cpu.windup && messageTime <= 0 && !match.state.special?.domainWarn) cue("!", 0.22);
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
    me.stun > 0 ? "資訊過載暈眩中！" :
    me.guard ? (state.special?.domain?.owner === 1 || state.special?.domainWarn?.owner === 1 ? "簡易領域格擋中" : "格擋中") :
    me.exhausted ? "體力耗盡，放下雙手" : "";
  if (guardState.textContent !== label) {
    guardState.textContent = label;
    guardState.hidden = !label;
    guardState.classList.toggle("tired", Boolean(me.exhausted || me.stun > 0));
  }
  $("clock").textContent = String(Math.ceil(state.remaining)).padStart(2, "0");
  state.players.forEach((player, index) => {
    hpMeters[index].value = player.hp;
    staMeters[index].value = player.stamina;
    if (state.special) {
      energyMeters[index].value = player.energy ?? 0;
      const awk = Boolean(player.awakened || state.special.domain?.who === player.who);
      if (awk !== prevAwakened[index]) {
        prevAwakened[index] = awk;
        drawJujutsuPortrait($(index === 0 ? "mine" : "other"), player.who, awk);
      }
    }
  });
  if (state.special && phase === "fight") {
    const canDomain = me.energy >= 100 && !state.special.domain && !state.special.domainWarn && me.stun <= 0;
    domainBtn.hidden = !canDomain;
  } else {
    domainBtn.hidden = true;
  }
  const home = phase === "home" || phase === "leaving";
  draw(
    ctx,
    state,
    home ? myFace : opponentFace,
    elapsed,
    home,
    fall,
    home ? profile.character : rival,
    phase === "jjk_intro" ? jjkIntro : null,
  );
  renderId = requestAnimationFrame(render);
}
// Report first-frame failures to the loader before exposing the menu.
let renderId;
render(previous);
