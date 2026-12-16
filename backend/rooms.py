"""Two-player rooms joined with a four-digit invite code.

Boxing: the Pi is the referee. Players send actions; the server runs the
round (hit points, stamina, guard, timing) and streams the state back.

Dino: both browsers run the same course from one shared random seed. The
server relays each runner's inputs and snapshots, and announces the result
once both runners are out.
"""

from __future__ import annotations

import asyncio
import json
import secrets
import time
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from . import records

router = APIRouter()

GAMES = ("boxing", "dino")
MAX_ROOMS = 100
MAX_MESSAGE = 24_000  # a 32x32 face PNG is about 2 KB as a data URL
COUNTDOWN = 3.0
TICK = 1 / 30

# Match frontend/boxing/match.js so both modes feel the same.
PUNCH_DURATION = 0.4
IMPACT = 0.16
PUNCH_COOLDOWN = 0.5
BLOCK_COST = 30
ROUND_SECONDS = 60.0

rooms: dict[str, "Room"] = {}


def fighter() -> dict[str, Any]:
    return {
        "hp": 100, "stamina": 100.0, "guard": False, "exhausted": False,
        "punch": None, "windup": 0, "hurt": 0.0, "block": 0.0,
        "thrown": 0, "landed": 0, "blocks": 0,
    }


def drain_guard(player: dict[str, Any], cost: float) -> None:
    player["stamina"] = max(0.0, player["stamina"] - cost)
    if not player["stamina"]:
        player["guard"] = False
        player["exhausted"] = True


class BoxingMatch:
    """Server port of LocalMatch, with a human on both sides."""

    def __init__(self) -> None:
        self.players = [fighter(), fighter()]
        self.next_punch = [0.0, 0.0]
        self.remaining = ROUND_SECONDS
        self.over = False
        self.events: list[dict[str, Any]] = []

    def act(self, index: int, action: str) -> None:
        player = self.players[index]
        if self.over:
            return
        if action == "IDLE":
            player["guard"] = False
            player["exhausted"] = False
            return
        if player["exhausted"]:
            return
        if action == "GUARD":
            # A raised guard cancels a swing. An unlanded punch deals no damage.
            if player["stamina"] > 0:
                player["punch"] = None
                player["guard"] = True
            return
        if action not in ("PUNCH_L", "PUNCH_R") or player["guard"] or player["stamina"] < 10:
            return
        now = time.monotonic()
        if now < self.next_punch[index] or player["punch"]:
            return
        self.next_punch[index] = now + PUNCH_COOLDOWN
        player["stamina"] -= 10
        player["thrown"] += 1
        player["punch"] = {"action": action, "elapsed": 0.0}

    def hit(self, index: int) -> None:
        attacker = self.players[index]
        target = self.players[1 - index]
        blocked = target["guard"]
        if blocked:
            drain_guard(target, BLOCK_COST)
            target["block"] = 0.23
            target["blocks"] += 1
        else:
            target["hp"] = max(0, target["hp"] - 10)
            target["hurt"] = 0.25
            attacker["landed"] += 1
        self.events.append({"type": "hit", "attacker": index, "blocked": blocked})

    def tick(self, dt: float) -> None:
        if self.over:
            return
        dt = min(dt, self.remaining)
        for index, player in enumerate(self.players):
            player["block"] = max(0.0, player["block"] - dt)
            player["hurt"] = max(0.0, player["hurt"] - dt)
            punch = player["punch"]
            if punch:
                before = punch["elapsed"]
                punch["elapsed"] += dt
                if before < IMPACT <= punch["elapsed"]:
                    self.hit(index)
                if punch["elapsed"] >= PUNCH_DURATION:
                    player["punch"] = None
            elif player["guard"]:
                drain_guard(player, dt * 8)
            elif not player["block"]:
                player["stamina"] = min(100.0, player["stamina"] + dt * 15)
        self.remaining = max(0.0, self.remaining - dt)
        self.over = self.remaining <= 0 or any(p["hp"] <= 0 for p in self.players)

    def view(self, seat: int) -> dict[str, Any]:
        """State for one player, ordered [self, opponent] as match.js expects."""
        def public(p: dict[str, Any]) -> dict[str, Any]:
            punch = p["punch"]
            return {
                **p,
                "stamina": round(p["stamina"], 1),
                "hurt": round(p["hurt"], 3),
                "block": round(p["block"], 3),
                "punch": {"action": punch["action"], "elapsed": round(punch["elapsed"], 3)} if punch else None,
            }
        return {
            "players": [public(self.players[seat]), public(self.players[1 - seat])],
            "remaining": round(self.remaining, 2),
            "over": self.over,
        }


class Room:
    def __init__(self, game: str, code: str) -> None:
        self.game = game
        self.code = code
        self.seats: list[WebSocket | None] = [None, None]
        self.players: list[str | None] = [None, None]
        self.names: list[str | None] = [None, None]
        self.started = False
        self.rematch: set[int] = set()
        self.match: BoxingMatch | None = None
        self.loop: asyncio.Task[None] | None = None
        self.ready: set[int] = set()
        self.results: list[dict[str, int]] = [{}, {}]
        self.created = time.time()

    @property
    def full(self) -> bool:
        return all(self.seats)

    async def send(self, seat: int, message: dict[str, Any]) -> None:
        ws = self.seats[seat]
        if ws is None:
            return
        try:
            await ws.send_text(json.dumps(message, separators=(",", ":")))
        except Exception:
            pass

    async def start(self) -> None:
        self.started = True
        self.rematch.clear()
        if self.game == "boxing":
            self.match = BoxingMatch()
            for seat in (0, 1):
                await self.send(seat, {"type": "start", "countdown": COUNTDOWN, "state": self.match.view(seat),
                                       "names": [self.names[seat], self.names[1-seat]]})
            self.stop_loop()
            self.loop = asyncio.create_task(self.run_boxing())
        else:
            self.ready.clear()
            self.results = [{}, {}]
            seed = secrets.randbelow(2**31 - 1) + 1
            for seat in (0, 1):
                await self.send(seat, {"type": "start", "countdown": COUNTDOWN, "seed": seed,
                                       "names": [self.names[seat], self.names[1-seat]]})

    async def run_boxing(self) -> None:
        match = self.match
        assert match is not None
        await asyncio.sleep(COUNTDOWN)
        last = time.monotonic()
        while self.match is match and not match.over and self.full:
            await asyncio.sleep(TICK)
            now = time.monotonic()
            match.tick(min(0.1, now - last))
            last = now
            events, match.events = match.events, []
            for seat in (0, 1):
                for event in events:
                    await self.send(seat, {
                        "type": "hit",
                        "attacker": 0 if event["attacker"] == seat else 1,
                        "blocked": event["blocked"],
                    })
                await self.send(seat, {"type": "state", "state": match.view(seat)})
        if self.match is match and match.over:
            stats = [dict(ticks=round((ROUND_SECONDS - match.remaining) * 10),
                          hp=p["hp"], thrown=p["thrown"], landed=p["landed"], blocks=p["blocks"])
                     for p in match.players]
            saved = await records.finish("boxing", tuple(self.players), stats)
            for seat in (0, 1):
                await self.send(seat, {"type": "game_over", "state": match.view(seat), "record": saved})
            self.started = False

    def stop_loop(self) -> None:
        if self.loop and not self.loop.done():
            self.loop.cancel()
        self.loop = None

    async def handle(self, seat: int, msg: dict[str, Any]) -> None:
        kind = msg.get("type")
        peer = 1 - seat
        if self.game == "dino" and not self.started:
            if not self.full:
                return
            if kind == "ready" and not any(self.results):
                self.ready.add(seat)
                if len(self.ready) == 2:
                    await self.start()
                else:
                    await self.send(peer, {"type": "peer_ready"})
                return
            if kind != "rematch" or not all(self.results):
                return
        if kind == "rematch":
            if self.started or not self.full:
                return
            self.rematch.add(seat)
            if len(self.rematch) == 2:
                await self.start()
            else:
                await self.send(peer, {"type": "rematch_wait"})
            return

        if self.game == "boxing":
            if kind == "action" and self.match and self.started:
                action = msg.get("action")
                if isinstance(action, str):
                    self.match.act(seat, action)
            elif kind == "character" and isinstance(msg.get("character"), str):
                await self.send(peer, {"type": "character", "character": msg["character"][:12]})
            elif kind == "face_texture":
                png = msg.get("png")
                if isinstance(png, str) and png.startswith("data:image/png;base64,"):
                    await self.send(peer, {"type": "face_texture", "png": png})
            return

        # Dino: relay the runner to the peer, judge once both are out.
        if kind in ("input", "snap", "profile"):
            relay = {k: v for k, v in msg.items() if k in ("type", "action", "y", "v", "duck", "alive", "coins", "time", "dino", "delay", "buff", "bonus")}
            await self.send(peer, relay)
        elif kind == "dead" and self.started:
            if self.results[seat]:
                return
            elapsed, coins = msg.get("time"), msg.get("coins")
            if not (type(elapsed) in (int, float) and 0 <= elapsed <= 86400
                    and type(coins) is int and 0 <= coins <= 300000):
                return
            bonus = msg.get("bonus", 0)
            if type(bonus) is not int or not 0 <= bonus <= coins:
                bonus = 0
            ticks = int(elapsed * 10)
            results = self.results
            revived = msg.get("revived") is True and coins >= 52
            results[seat] = records.runner(ticks, coins, bonus, revived)
            # Only the second finisher writes and broadcasts, even if sends interleave.
            complete = all(results)
            if complete:
                saved = await records.finish("online", tuple(self.players), results)
                if self.results is not results:
                    return
            await self.send(peer, {"type": "snap", "alive": False, "bonus": bonus, "coins": coins, "time": msg.get("time")})
            if complete and self.results is results:
                self.started = False
                podium = [{"ticks": r["ticks"], "coins": r["coins"]} for r in results]
                for i, r in enumerate(results):
                    if r["bonus"]:
                        podium[i]["bonus"] = r["bonus"]
                for s in (0, 1):
                    await self.send(s, {
                        "type": "over",
                        "record": saved,
                        "scores": [results[s]["score"], results[1 - s]["score"]],
                        "results": [podium[s], podium[1 - s]],
                    })

    async def leave(self, seat: int) -> None:
        self.seats[seat] = None
        self.players[seat] = None
        self.names[seat] = None
        self.ready.clear()
        self.rematch.clear()
        self.results = [{}, {}]
        self.stop_loop()
        self.match = None
        self.started = False
        await self.send(1 - seat, {"type": "peer_left"})
        if not any(self.seats):
            rooms.pop(self.code, None)


def new_code() -> str | None:
    if len(rooms) >= MAX_ROOMS:
        return None
    for _ in range(50):
        code = f"{secrets.randbelow(10000):04d}"
        if code not in rooms:
            return code
    return None


def stats() -> dict[str, int]:
    return {
        "rooms_open": len(rooms),
        "room_players": sum(1 for room in rooms.values() for ws in room.seats if ws),
    }


@router.websocket("/ws/{game}")
async def play(websocket: WebSocket, game: str) -> None:
    await websocket.accept()
    if game not in GAMES:
        await websocket.close(code=4404)
        return
    room: Room | None = None
    seat = -1

    async def reply(message: dict[str, Any]) -> None:
        await websocket.send_text(json.dumps(message, separators=(",", ":")))

    try:
        while True:
            raw = await websocket.receive_text()
            if len(raw) > MAX_MESSAGE:
                continue
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if not isinstance(msg, dict):
                continue

            if room is None:
                kind = msg.get("type")
                if kind in ("create", "join"):
                    key = records.player_id(msg.get("token"))
                    name = await asyncio.to_thread(records.nickname, key) if key else None
                if kind == "create":
                    code = new_code()
                    if code is None:
                        await reply({"type": "error", "message": "伺服器房間已滿，請稍後再試"})
                        continue
                    room = Room(game, code)
                    rooms[code] = room
                    seat = 0
                    room.seats[0] = websocket
                    room.players[0], room.names[0] = key, name
                    await reply({"type": "room", "code": code, "seat": 0})
                elif kind == "join":
                    code = str(msg.get("code", ""))
                    target = rooms.get(code)
                    if not (len(code) == 4 and code.isdigit()) or target is None:
                        await reply({"type": "error", "message": "找不到這個邀請碼"})
                    elif target.game != game:
                        await reply({"type": "error", "message": "這個邀請碼屬於另一款遊戲"})
                    elif target.full or target.seats[1] is not None:
                        await reply({"type": "error", "message": "房間已滿"})
                    else:
                        room, seat = target, 1
                        room.seats[1] = websocket
                        room.players[1], room.names[1] = key, name
                        await reply({"type": "room", "code": code, "seat": 1})
                        await room.send(0, {"type": "peer_joined"})
                        if game == "boxing":
                            await room.start()
                elif kind == "ping":
                    await reply({"type": "pong", "t": msg.get("t")})
                continue

            if msg.get("type") == "ping":
                await reply({"type": "pong", "t": msg.get("t")})
                continue
            await room.handle(seat, msg)
    except WebSocketDisconnect:
        pass
    finally:
        if room is not None and seat >= 0:
            await room.leave(seat)
