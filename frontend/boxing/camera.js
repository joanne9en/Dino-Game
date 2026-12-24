import { READY_PROMPT } from "../js/boxing_motion.js";
import { PoseTracker } from "../js/pose_tracker.js";

export function camera(action, guard, enabled, onlinePunchUntil) {
  const $ = (id) => document.getElementById(id);
  const feed = document.querySelector(".feed");
  const setupFeedHost = $("setup-feed-host");
  const monitor = $("motion-monitor");
  const monitorSlot = $("monitor-slot");
  const liveStatus = $("motion-live-status");
  const video = feed.querySelector("video");
  const dialog = $("setup");
  const status = (message) => {
    $("status").textContent = message;
  };
  const tests = new Set();
  let stream,
    tracker,
    active = false,
    previewHidden = false,
    lastPunchLabel = "",
    lastPunchUntil = 0,
    generation = 0,
    timeout;

  function mountFeedToDialog() {
    if (setupFeedHost && feed.parentElement !== setupFeedHost) {
      setupFeedHost.append(feed);
      feed.hidden = false;
      if (video.srcObject) video.play().catch(() => {});
    }
    if (monitor) monitor.hidden = true;
  }

  function mountFeedToMonitor() {
    if (monitorSlot && feed.parentElement !== monitorSlot) {
      monitorSlot.append(feed);
      feed.hidden = previewHidden;
      if (video.srcObject) video.play().catch(() => {});
    }
    if (monitor) monitor.hidden = false;
    const toggleBtn = $("toggle-cam-view");
    if (toggleBtn) toggleBtn.textContent = previewHidden ? "顯示畫面" : "隱藏畫面";
  }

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
    previewHidden = false;
    lastPunchLabel = "";
    lastPunchUntil = 0;
    mountFeedToDialog();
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
          boxing: true,
          onlinePunchUntil: () => active ? onlinePunchUntil?.() : undefined,
        },
        onStatus: (message) => {
          if (token === generation) status(message);
        },
        onCalibrationUpdate(info) {
          if (info.phase === "counting") {
            if (active && liveStatus) liveStatus.textContent = info.message;
            return status(info.message);
          }
          clearTimeout(timeout);
          $("calibrate").disabled = false;
          if (active && liveStatus) {
            liveStatus.textContent = info.phase === "done" ? "● 校準完成 · 待機" : info.message;
          }
          status(
            info.phase === "done"
              ? "校準完成！單手腕高於同側肩膀就出拳，放低收拳。左右拳共用 0.5 秒冷卻。雙手腕都高於肩膀就格擋，每擋一拳扣 30 點體力，不扣血。"
              : info.message,
          );
        },
        onAction({ action: key }) {
          if (!["PUNCH_L", "PUNCH_R", "GUARD"].includes(key)) return;
          if (active) {
            if (key !== "GUARD") {
              lastPunchLabel = key === "PUNCH_L" ? "👊 左拳！" : "👊 右拳！";
              lastPunchUntil = performance.now() + 360;
              guard(false);
              action(key);
            }
          } else check(key);
        },
        onFrame(frame) {
          const held = frame.hasPose && frame.calibrated && frame.states.GUARD;
          if (active) {
            guard(held);
            if (liveStatus && !frame.calibrating) {
              const now = performance.now();
              liveStatus.textContent = !frame.hasPose
                ? "⚠ 請讓雙肩與手腕入鏡"
                : held
                  ? "🛡️ 格擋中"
                  : now < lastPunchUntil
                    ? lastPunchLabel
                    : "● 體感已啟用 · 待機";
            }
          } else if (held && !frame.calibrating) check("GUARD");
        },
      });
      model.attach(video, $("bones"));
      await model.init();
      if (token !== generation) return model.landmarker.close();
      tracker = model;
      tracker.start();
      $("calibrate").disabled = false;
      status("請讓雙肩和雙手腕入鏡，再按開始校準。");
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
    mountFeedToDialog();
    dialog.showModal();
    open();
  };
  $("device").onchange = open;
  function runCalibrate() {
    if (!tracker) return;
    tests.clear();
    $("checks").textContent = "○ 左拳　○ 右拳　○ 格擋";
    $("ready").disabled = true;
    $("calibrate").textContent = "重新校準";
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      tracker.calibrating = false;
      status(READY_PROMPT + "，再按重新校準。");
      if (active && liveStatus) liveStatus.textContent = "校準逾時，請按重新校準";
    }, 15000);
    tracker.startCalibration();
  }
  $("calibrate").onclick = runCalibrate;
  const recalBtn = $("recalibrate");
  if (recalBtn) recalBtn.onclick = runCalibrate;
  const toggleViewBtn = $("toggle-cam-view");
  if (toggleViewBtn) {
    toggleViewBtn.onclick = () => {
      previewHidden = !previewHidden;
      feed.hidden = previewHidden;
      if (tracker) tracker.config.drawOverlay = !previewHidden;
      toggleViewBtn.textContent = previewHidden ? "顯示畫面" : "隱藏畫面";
    };
  }
  const stopBarBtn = $("stop-motion-bar");
  if (stopBarBtn) stopBarBtn.onclick = stop;
  $("ready").onclick = () => {
    // Keep live camera + skeleton overlay visible in the bottom monitor bar (like Dino Dash)!
    previewHidden = false;
    tracker.config.drawOverlay = true;
    active = true;
    dialog.close();
    mountFeedToMonitor();
    enabled(true);
  };
  $("keyboard").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!active) stop();
  };
  window.addEventListener("pagehide", stop);
  return stop;
}
