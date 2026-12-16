// Run against a running FastAPI or Nginx instance, without requesting a camera.
import assert from "node:assert/strict";
import test from "node:test";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:8000");

async function get(path) {
  const response = await fetch(new URL(path, origin), {
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.status, 200, path);
  return response;
}

test("lobby opens each page and each page links back", async () => {
  const lobby = await (await get("/")).text();
  for (const path of ["/boxing.html", "/js/dino/index.html", "/motion.html", "/arcade/records.html"]) {
    assert.ok(lobby.includes(`href="${path}"`), path);
    const page = await (await get(path)).text();
    assert.match(page, /href="\/"/, path);
  }
});

test("game assets load from their public paths", async () => {
  const paths = [
    "/arcade/lobby.css", "/arcade/boxing.webp", "/arcade/dino.webp",
    "/arcade/lobby.js", "/arcade/player.js", "/arcade/records.css", "/arcade/records.js",
    "/boxing/portrait.js", "/boxing/art.js", "/boxing/editor.js", "/boxing/network.js", "/boxing/match.js",
    "/boxing/jim.png", "/boxing/gloves.png", "/boxing/NOVA.svg", "/boxing/REX.svg", "/boxing/YUKI.svg", "/boxing/ZED.svg",
    "/js/boxing_motion.js", "/boxing/main.js", "/boxing/ring.png", "/boxing/camera.js", "/boxing/online.js",
    "/js/dino/style.css", "/js/dino/pixel.ttf", "/js/dino/js/game.js",
    "/js/dino/js/motion.js", "/js/pose_tracker.js",
  ];
  for (const path of paths) {
    const response = await get(path);
    assert.doesNotMatch(response.headers.get("content-type") ?? "", /text\/html/, path);
    assert.ok((await response.arrayBuffer()).byteLength, path);
  }
});

test("health and motion WebSocket round trip", async () => {
  assert.equal((await (await get("/api/health")).json()).status, "ok");
  const url = new URL("/ws/poc", origin);
  url.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(url);
  const t = Date.now();
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("pong timeout")), 8000);
      ws.onerror = () => reject(new Error("WebSocket connection failed"));
      ws.onclose = () => {
        clearTimeout(timer);
        reject(new Error("socket closed before pong"));
      };
      ws.onmessage = ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.type === "welcome") ws.send(JSON.stringify({ type: "ping", t }));
        if (msg.type === "pong" && msg.t === t) {
          clearTimeout(timer);
          resolve();
        }
      };
    });
  } finally {
    ws.close();
  }
});

// Opens a socket to /ws/{game} and collects its JSON messages.
function client(game) {
  const url = new URL("/ws/" + game, origin);
  url.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(url);
  const inbox = [];
  const waiters = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    const i = waiters.findIndex((w) => w.type === msg.type);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  };
  const opened = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error(game + " socket failed"));
  });
  return {
    ws,
    opened,
    send: (msg) => ws.send(JSON.stringify(msg)),
    next(type) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no " + type)), 8000);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
  };
}

test("two players meet with a four-digit code and the server referees boxing", async () => {
  const host = client("boxing");
  const guest = client("boxing");
  try {
    await Promise.all([host.opened, guest.opened]);
    host.send({ type: "create" });
    const { code } = await host.next("room");
    assert.match(code, /^\d{4}$/);
    guest.send({ type: "join", code: "x" + code.slice(1) });
    assert.equal((await guest.next("error")).type, "error");
    guest.send({ type: "join", code });
    const [a, b] = await Promise.all([host.next("start"), guest.next("start")]);
    assert.equal(a.state.players.length, 2);
    assert.equal(b.state.players[0].hp, 100);
    guest.send({ type: "face_texture", png: "data:image/png;base64,AAAA" });
    assert.equal((await host.next("face_texture")).png, "data:image/png;base64,AAAA");
    const state = await host.next("state"); // first tick after the countdown
    assert.ok(state.state.remaining <= 60);
    host.send({ type: "action", action: "PUNCH_L" });
    host.send({ type: "action", action: "PUNCH_R" }); // Too early, must never replay.
    assert.deepEqual(await guest.next("hit"), { type: "hit", attacker: 1, blocked: false });
    host.send({ type: "action", action: "GUARD" });
    // Wait for the server to apply the guard before the other player punches.
    async function waitForState(client, matches) {
      for (let i = 0; i < 100; i++) {
        const { state } = await client.next("state");
        if (matches(state.players)) return state.players;
      }
      assert.fail("Expected boxing state not received");
    }
    const players = await waitForState(guest, p => p[1].guard);
    assert.equal(players[0].hp, 90);
    guest.send({ type: "action", action: "PUNCH_R" });
    assert.deepEqual(await host.next("hit"), { type: "hit", attacker: 0, blocked: false });
    assert.deepEqual(await host.next("hit"), { type: "hit", attacker: 1, blocked: true });
    const afterBlock = await waitForState(host, p => p[0].blocks === 1);
    assert.equal(afterBlock[0].hp, 100);
    assert.ok(afterBlock[0].stamina <= players[1].stamina - 30);
    host.send({ type: "action", action: "IDLE" });
    // Network round trips may already exceed the 500 ms cooldown.
    await new Promise(resolve => setTimeout(resolve, 550));
    const ready = await waitForState(host, p => !p[0].guard && p[0].stamina > afterBlock[0].stamina);
    assert.equal(ready[0].thrown, 1);
    host.send({ type: "action", action: "PUNCH_R" });
    const next = await waitForState(host, p => p[0].thrown === 2);
    assert.equal(next[0].punch.action, "PUNCH_R");
    assert.equal(next[1].hp, 90);
  } finally {
    host.ws.close();
    guest.ws.close();
  }
});

test("dino rooms share one seed and report both scores", async () => {
  const host = client("dino");
  const guest = client("dino");
  try {
    await Promise.all([host.opened, guest.opened]);
    host.send({ type: "create" });
    const { code } = await host.next("room");
    guest.send({ type: "join", code });
    await host.next("peer_joined");
    host.send({ type: "ready" });
    await guest.next("peer_ready");
    guest.send({ type: "ready" });
    const [a, b] = await Promise.all([host.next("start"), guest.next("start")]);
    assert.equal(a.seed, b.seed);
    host.send({ type: "input", action: "jump" });
    assert.equal((await guest.next("input")).action, "jump");
    guest.send({ type: "input", action: "fog" });
    assert.equal((await host.next("input")).action, "fog");
    host.send({ type: "snap", buff: {ice: 2}, delay: 160, bonus: 1 });
    assert.equal((await guest.next("snap")).buff.ice, 2);
    host.send({ type: "dead", score: 130, coins: 2, bonus: 1, time: 10 });
    guest.send({ type: "dead", score: 90, coins: 1, time: 8 });
    const result = await host.next("over");
    assert.deepEqual(result.results, [{ticks: 100, coins: 2, bonus: 1}, {ticks: 80, coins: 1}]);
    assert.deepEqual(result.scores, [130, 90]);
    assert.deepEqual((await guest.next("over")).scores, [90, 130]);
    host.send({ type: "rematch" });
    await guest.next("rematch_wait");
    guest.send({ type: "rematch" });
    assert.equal((await host.next("start")).seed, (await guest.next("start")).seed);
  } finally {
    host.ws.close();
    guest.ws.close();
  }
});
