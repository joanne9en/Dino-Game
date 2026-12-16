"""Pi-Motion Arcade — local game pages and motion diagnostics."""

from __future__ import annotations

import json
import socket
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .rooms import router as rooms_router, stats as room_stats
from . import records

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"

@asynccontextmanager
async def lifespan(app: FastAPI):
    records.initialize()
    yield


app = FastAPI(title="Pi-Motion Arcade", version="0.1.0", lifespan=lifespan)
app.include_router(records.router)

# In Compose, Nginx serves the frontend and the API image contains only backend/.
for folder in ("arcade", "boxing", "js"):
    if (FRONTEND_DIR / folder).is_dir():
        app.mount(f"/{folder}", StaticFiles(directory=FRONTEND_DIR / folder), name=folder)


@app.get("/boxing.html")
async def boxing() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "boxing.html")


@app.get("/motion.html")
async def motion() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "motion.html")


active_ws_clients = 0
total_actions_received = 0
recent_actions: deque[dict[str, Any]] = deque(maxlen=40)


def read_pi_metrics() -> dict[str, Any]:
    """Read lightweight Linux ARM metrics directly from /sys and /proc."""
    temp_c: float | None = None
    try:
        raw = Path("/sys/class/thermal/thermal_zone0/temp").read_text().strip()
        temp_c = round(int(raw) / 1000.0, 1)
    except Exception:
        pass

    ram_total_mb: int | None = None
    ram_used_mb: int | None = None
    ram_avail_mb: int | None = None
    try:
        meminfo: dict[str, int] = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            parts = line.split()
            if len(parts) >= 2:
                meminfo[parts[0].rstrip(":")] = int(parts[1])
        total_kb = meminfo.get("MemTotal")
        avail_kb = meminfo.get("MemAvailable")
        if total_kb and avail_kb is not None:
            ram_total_mb = round(total_kb / 1024)
            ram_avail_mb = round(avail_kb / 1024)
            ram_used_mb = ram_total_mb - ram_avail_mb
    except Exception:
        pass

    return {
        "hostname": socket.gethostname(),
        "temp_c": temp_c,
        "ram_used_mb": ram_used_mb,
        "ram_avail_mb": ram_avail_mb,
        "ram_total_mb": ram_total_mb,
        "active_ws_clients": active_ws_clients,
        "total_actions_received": total_actions_received,
        **room_stats(),
        "server_time_ms": int(time.time() * 1000),
    }


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(
        FRONTEND_DIR / "index.html",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/health")
async def health() -> JSONResponse:
    return JSONResponse({"status": "ok", **read_pi_metrics()})


@app.get("/api/poc/recent")
async def poc_recent() -> JSONResponse:
    return JSONResponse({"count": total_actions_received, "recent": list(recent_actions)})


@app.websocket("/ws/poc")
async def ws_poc(websocket: WebSocket) -> None:
    global active_ws_clients, total_actions_received
    await websocket.accept()
    active_ws_clients += 1
    try:
        await websocket.send_json(
            {
                "type": "welcome",
                "hostname": socket.gethostname(),
                "server_time_ms": int(time.time() * 1000),
            }
        )
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue

            msg_type = msg.get("type")
            if msg_type == "ping":
                await websocket.send_json(
                    {
                        "type": "pong",
                        "t": msg.get("t"),
                        "server_ms": int(time.time() * 1000),
                    }
                )
            elif msg_type == "action":
                total_actions_received += 1
                entry = {
                    "seq": total_actions_received,
                    "ts": time.strftime("%H:%M:%S"),
                    "action": msg.get("action"),
                    "meta": msg.get("meta"),
                }
                recent_actions.append(entry)
                print(
                    f"[ACTION #{entry['seq']}] {entry['ts']} {entry['action']} {entry['meta']}",
                    flush=True,
                )
                await websocket.send_json(
                    {
                        "type": "ack",
                        "action": msg.get("action"),
                        "total_actions": total_actions_received,
                        "server_ms": int(time.time() * 1000),
                    }
                )
    except WebSocketDisconnect:
        pass
    finally:
        active_ws_clients = max(0, active_ws_clients - 1)


# Registered after /ws/poc so the fixed path keeps priority over /ws/{game}.
app.include_router(rooms_router)
