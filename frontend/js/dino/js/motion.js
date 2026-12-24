const get = (id) => document.getElementById(id),
  button = get("enableCam"),
  panel = get("monitor"),
  status = get("motionStatus"),
  video = panel.querySelector("video"),
  link = get("linkState");
let tracker,
  ws,
  ready = false,
  active = false,
  session = 0;
function stand() {
  window.dinoInput(0, "stand");
}
function stop() {
  session++;
  ready = active = false;
  tracker?.stop();
  stand();
  video.srcObject?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  ws?.close();
  ws = null;
  panel.hidden = true;
  button.disabled = false;
  button.textContent = "啟用 P1 鏡頭";
}
function connect() {
  // The public gateway only forwards game sockets. Pose detection runs locally.
  if (location.port === "8443") {
    link.textContent = "體感辨識在本機執行";
    return;
  }
  const socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/ws/poc",
  );
  ws = socket;
  link.textContent = "體感監控連線中";
  socket.onopen = () => {
    if (ws === socket) link.textContent = "體感監控已連線";
  };
  const beat=setInterval(()=>{
    if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:"ping",t:performance.now()}))
  },30000)
  socket.onmessage=event=>{
    if(ws!==socket)return;
    const msg=JSON.parse(event.data);
    if(msg.type==="ack")link.textContent="Pi 已收到 "+msg.action+" · "+msg.total_actions
  }
  socket.onclose = () => {
    clearInterval(beat);
    if (ws === socket) link.textContent = "體感監控未連線，辨識仍在本機執行";
  };
}
function calibrate() {
  ready = false;
  stand();
  tracker.startCalibration(3000);
  if (!ws || ws.readyState > 1) connect();
}
get("resetPose").onclick = calibrate;
get("assist").onchange = (e) =>
  tracker?.updateConfig({ noJumpAssist: e.target.checked });
button.onclick = async () => {
  if (active) {
    stop();
    return;
  }
  const token = ++session;
  button.disabled = true;
  button.textContent = "載入中…";
  get("error").textContent = "";
  let stage = "找不到組員的 /js/pose_tracker.js，請確認部署位置";
  try {
    if (!tracker) {
      const { PoseTracker } = await import("/js/pose_tracker.js");
      const instance = new PoseTracker({
        onCalibrationUpdate(info) {
          if (info.phase === "counting")
            status.textContent =
              info.warning || "站穩校準 " + info.remainingSec + " 秒";
          else if (info.phase === "done") {
            ready = true;
            status.textContent = "校準完成";
          } else if (info.phase === "failed") {
            ready = false;
            status.textContent = "請重新校準";
          }
        },
        onAction({ action, meta }) {
          if (!ready || !active || !["JUMP", "DUCK"].includes(action)) return;
          if (action === "JUMP") {
            stand();
            window.dinoInput(0, "jump");
          }
          if (ws?.readyState === WebSocket.OPEN)
            ws.send(JSON.stringify({ type: "action", action, meta }));
        },
        onFrame({ hasPose, states }) {
          if (!active || !ready) return;
          window.dinoInput(0, hasPose && states.DUCK ? "duck" : "stand");
          status.textContent = !hasPose
            ? "請回到鏡頭前"
            : states.DUCK
              ? "↓ 蹲下"
              : states.JUMP
                ? "↑ 跳躍"
                : "已就緒 · 站立";
        },
      });
      stage = "模型載入失敗，請檢查電腦網路";
      instance.attach(video, get("bones"));
      await instance.init();
      tracker = instance;
    }
    if (token !== session) return;
    stage = "請確認使用 localhost，允許攝影機並關閉其他使用鏡頭的分頁";
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 360 } },
      audio: false,
    });
    if (token !== session) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    stream.getVideoTracks()[0].onended = stop;
    video.srcObject = stream;
    await video.play();
    if (token !== session) return;
    active = true;
    panel.hidden = false;
    button.textContent = "關閉鏡頭";
    button.disabled = false;
    tracker.start();
    calibrate();
  } catch (e) {
    if (token === session) {
      stop();
      get("error").textContent = stage;
      console.error(e);
    }
  }
};
addEventListener("pagehide", stop);
