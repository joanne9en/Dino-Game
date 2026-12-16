// Room dialog for online boxing: create a room and share its four-digit
// invite code, or join one. The server referees the round; once both
// players are in, onStart receives the socket and the opening state.
export function online(onStart) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("room");
  const input = $("code-input");
  let socket = null;
  let playing = false;

  function status(text, error = false) {
    $("room-status").textContent = text;
    $("room-status").classList.toggle("error", error);
  }

  function close() {
    playing = false;
    if (socket && socket.readyState <= 1) socket.close();
    socket = null;
  }

  function connect(first) {
    close();
    const ws = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/boxing",
    );
    socket = ws;
    ws.onopen = () => ws.send(JSON.stringify({...first, token: Arcade.player().token}));
    ws.onerror = () => {
      if (socket === ws) status("連不上伺服器，請確認網路", true);
    };
    ws.onclose = () => {
      if (socket === ws && !playing) status("連線已中斷", true);
    };
    ws.addEventListener("message", ({ data }) => {
      if (socket !== ws) return;
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (msg.type === "room") {
        $("room-code").textContent = msg.code;
        $("room-code").hidden = false;
        $("join-form").hidden = true;
        status(msg.seat === 0 ? "把邀請碼告訴朋友，等待對手加入…" : "已加入，準備開始…");
      } else if (msg.type === "error") {
        status(msg.message, true);
        input.select();
      } else if (msg.type === "start") {
        playing = true;
        if (dialog.open) dialog.close();
        onStart({ socket: ws, state: msg.state, names: msg.names });
      }
    });
  }

  $("host").onclick = () => {
    $("room-title").textContent = "建立房間";
    $("room-code").hidden = true;
    $("join-form").hidden = true;
    status("建立中…");
    dialog.showModal();
    connect({ type: "create" });
  };

  $("join").onclick = () => {
    close();
    $("room-title").textContent = "加入房間";
    $("room-code").hidden = true;
    $("join-form").hidden = false;
    status("輸入朋友給你的 4 位數邀請碼");
    input.value = "";
    dialog.showModal();
    input.focus();
  };

  input.oninput = () => {
    input.value = input.value.replace(/\D/g, "").slice(0, 4);
  };

  $("join-form").onsubmit = (event) => {
    event.preventDefault();
    if (!/^\d{4}$/.test(input.value)) return status("邀請碼是 4 位數字", true);
    status("連線中…");
    connect({ type: "join", code: input.value });
  };

  $("room-cancel").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!playing) close();
  };

  return { close };
}
