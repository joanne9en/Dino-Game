import { BOXING } from "../js/boxing_motion.js";
import { PoseTracker, SENSITIVITY } from "../js/pose_tracker.js";
import { IMPACT } from "./match.js";

// Hands returning to a high guard right after a punch must not raise the
// guard before the punch lands: a raised guard cancels an unlanded punch,
// and online the server sees both messages about one impact time apart.
const GUARD_HOLDOFF_MS = 120;

function savedLevel() {
  try {
    const level = localStorage.getItem("boxing-sensitivity");
    if (level in SENSITIVITY) return level;
  } catch {
    /* Storage is optional. */
  }
  return "medium";
}

export function camera(action, guard, enabled, onlinePunchUntil) {
  const $ = (id) => document.getElementById(id);
  const level = $("sensitivity");
  level.value = savedLevel();
  level.onchange = () => {
    tracker?.updateConfig({ sensitivity: SENSITIVITY[level.value] });
    try {
      localStorage.setItem("boxing-sensitivity", level.value);
    } catch {
      /* Storage is optional. */
    }
  };
  const video = document.querySelector("video");
  const dialog = $("setup");
  const status = (message) => {
    $("status").textContent = message;
  };
  const tests = new Set();
  let stream,
    tracker,
    active = false,
    generation = 0,
    timeout, stage;
  function check(key) {
    tests.add(key);
    $("checks").textContent = ["PUNCH_L", "PUNCH_R", "GUARD"]
      .map(
        (name, index) =>
          (tests.has(name) ? "✓ " : "○ ") + ["左拳", "右拳", "格擋"][index],
      )
      .join("　");
    $("ready").disabled = tests.size !== 3;
  }
  function stop() {
    generation++;
    clearTimeout(timeout);
    active = false;
    guard(false);
    enabled(false);
    tracker?.stop();
    tracker?.landmarker?.close();
    tracker = null;
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    $("calibrate").disabled = true;
    $("ready").disabled = true;
  }

  async function open() {
    stop();
    const token = generation;
    tests.clear();
    $("checks").textContent = "○ 左拳　○ 右拳　○ 格擋";
    $("calibrate").textContent = "開始校準";
    status("請允許使用攝影機");
    try {
      const id = $("device").value;
      const source = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(id ? { deviceId: { exact: id } } : {}),
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
        },
      });
      if (token !== generation)
        return source.getTracks().forEach((track) => track.stop());
      stream = source;
      const track = source.getVideoTracks()[0];
      track.onended = () => {
        if (token !== generation) return;
        stop();
        status("攝影機已中斷，請重新開啟。");
      };
      video.srcObject = source;
      await video.play();
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (token !== generation) return;
      $("device").replaceChildren(
        ...devices
          .filter((d) => d.kind === "videoinput")
          .map((d) => new Option(d.label, d.deviceId)),
      );
      $("device").value = track.getSettings().deviceId;
      const model = new PoseTracker({
        config: {
          quickGuard: true,
          boxing: true,
          onlinePunchUntil: () => active ? onlinePunchUntil?.() : undefined,
          impactMs: IMPACT * 1000 + GUARD_HOLDOFF_MS,
          sensitivity: SENSITIVITY[level.value] ?? 1,
        },
        onStatus: (message) => {
          if (token === generation) status(message);
        },
        onCalibrationUpdate(info) {
          if (info.phase === "counting") {
            if (stage !== info.stage) {
              stage = info.stage;
              clearTimeout(timeout);
              timeout = setTimeout(() => {
                model.calibrating = false;
                status(BOXING.stages[stage].prompt + "。有效姿勢不足，請重新校準。");
              }, BOXING.stageTimeoutMs);
            }
            return status(info.message);
          }
          clearTimeout(timeout);
          $("calibrate").disabled = false;
          status(
            info.phase === "done"
              ? "校準完成！先收拳至下巴，再試左右拳。雙拳護額或雙手放頭頂、手肘外張，骨架變黃代表格擋成功。"
              : info.message,
          );
        },
        onAction({ action: key }) {
          if (!["PUNCH_L", "PUNCH_R", "GUARD"].includes(key)) return;
          if (active) {
            if (key !== "GUARD") {
              guard(false);
              action(key);
            }
          } else check(key);
        },
        onFrame(frame) {
          const held = frame.hasPose && frame.calibrated && frame.states.GUARD;
          if (active) guard(held);
          else if (held && !frame.calibrating) check("GUARD");
        },
      });
      model.attach(video, $("bones"));
      await model.init();
      if (token !== generation) return model.landmarker.close();
      tracker = model;
      tracker.start();
      $("calibrate").disabled = false;
      status("請讓頭部、肩膀、手肘與手腕入鏡，再按開始校準。");
    } catch (error) {
      if (token !== generation) return;
      stop();
      status(
        error.name === "NotAllowedError"
          ? "請允許攝影機權限後重試，或選用鍵盤。"
          : "無法啟動，請檢查鏡頭與網路，使用 localhost 或 HTTPS。",
      );
    }
  }
  $("motion").onclick = () => {
    dialog.showModal();
    open();
  };
  $("device").onchange = open;
  $("calibrate").onclick = () => {
    tests.clear();
    $("checks").textContent = "○ 左拳　○ 右拳　○ 格擋";
    $("ready").disabled = true;
    $("calibrate").textContent = "重新校準";
    stage = null;
    tracker.startCalibration();
  };
  $("ready").onclick = () => {
    // The calibration preview is hidden during play.
    tracker.config.drawOverlay = false;
    active = true;
    enabled(true);
    dialog.close();
  };
  $("keyboard").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!active) stop();
  };
  window.addEventListener("pagehide", stop);
  return stop;
}
