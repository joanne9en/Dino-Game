window.Arcade = (() => {
  const key = "arcade-player-v1";

  function player() {
    try {
      const p = JSON.parse(localStorage.getItem(key));
      if (/^[a-f0-9]{64}$/.test(p?.token) && typeof p.name === "string") return p;
    } catch {}
    return {};
  }

  function randomHex(size) {
    return Array.from(crypto.getRandomValues(new Uint8Array(size)),
      n => n.toString(16).padStart(2, "0")).join("");
  }

  async function api(path, method = "GET", body, token = player().token) {
    const headers = {};
    if (token) headers.Authorization = "Bearer " + token;
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch("/api/" + path, {
      method, headers, body: JSON.stringify(body), cache: "no-store",
      keepalive: method === "POST", signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      const message = (await response.json().catch(() => ({}))).detail;
      throw new Error(typeof message === "string" ? message : "無法讀取戰績，請稍後重試");
    }
    return response.json();
  }

  async function register(name) {
    const token = player().token || randomHex(32);
    const profile = await api("player", "PUT", {name}, token);
    try {
      localStorage.setItem(key, JSON.stringify({...profile, token}));
    } catch {
      throw new Error("請允許瀏覽器儲存資料，才能保留玩家身分");
    }
  }

  function message(status) {
    if (status === "saved") return "已記錄戰績";
    if (status === "guest") return "未計榜，雙方需使用不同玩家身分";
    return "戰績未儲存，請確認連線與暱稱";
  }

  async function soloRound() {
    const {token} = player();
    if (!token) return null;
    const {round_id, seed, drop_seed} = await api("dino/solo", "POST", {action: "start"}, token);
    let pending = Promise.resolve(true);
    return {
      seed, drop_seed,
      submit(block) {
        // A slow request must not let the final block overtake an earlier one.
        pending = pending.then(ok => ok && api("dino/solo", "POST", {round_id, ...block}, token))
          .catch(() => null);
        return pending;
      }
    };
  }
  return {player, api, register, message, soloRound};
})();
