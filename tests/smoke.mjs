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
  for (const path of ["/boxing.html", "/js/dino/index.html", "/motion.html"]) {
    assert.ok(lobby.includes(`href="${path}"`), path);
    const page = await (await get(path)).text();
    assert.match(page, /href="\/"/, path);
  }
});

test("game assets load from their public paths", async () => {
  const paths = [
    "/arcade/lobby.css", "/arcade/boxing.webp", "/arcade/dino.webp",
    "/boxing/main.js", "/boxing/ring.png", "/boxing/camera.js",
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
