"""One row per player per completed round. Never expose browser credentials."""
import asyncio
import base64
import binascii
import hashlib
import logging
import os
import re
import sqlite3
import time
import unicodedata
from contextlib import closing
from pathlib import Path
from threading import Lock
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from .dino import Race, CHUNK

router = APIRouter(prefix="/api")
DB = Path(os.getenv("ARCADE_DB", Path(__file__).resolve().parents[1] / "data" / "arcade.db"))
PAGE = 20


def connect():
    db = sqlite3.connect(DB, timeout=3)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize():
    DB.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS players (
                id TEXT PRIMARY KEY, name TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS boxers (
                player TEXT PRIMARY KEY REFERENCES players(id),
                character TEXT NOT NULL, cpu TEXT NOT NULL,
                rgba BLOB NOT NULL CHECK(length(rgba) = 4096)
            );
            CREATE TABLE IF NOT EXISTS results (
                match_id TEXT NOT NULL,
                player TEXT NOT NULL REFERENCES players(id),
                opponent TEXT REFERENCES players(id),
                played INTEGER NOT NULL,
                mode TEXT NOT NULL CHECK(mode IN ('boxing','solo','online')),
                outcome TEXT CHECK(outcome IN ('win','loss','draw')),
                ticks INTEGER NOT NULL,
                hp INTEGER, thrown INTEGER, landed INTEGER, blocks INTEGER,
                coins INTEGER, bonus INTEGER, revived INTEGER, score INTEGER,
                PRIMARY KEY (match_id, player)
            );
            CREATE INDEX IF NOT EXISTS history ON results(player, mode, played DESC);
            CREATE INDEX IF NOT EXISTS ranking ON results(mode, player);
        """)


def player_id(token):
    if isinstance(token, str) and re.fullmatch("[0-9a-f]{64}", token):
        return hashlib.sha256(token.encode()).hexdigest()
    return None


def identity(authorization):
    key = player_id(authorization.removeprefix("Bearer ")) if authorization.startswith("Bearer ") else None
    if not key:
        raise HTTPException(401, "請先在大廳設定暱稱")
    return key


class Profile(BaseModel):
    name: str = Field(min_length=1, max_length=16)


@router.put("/player")
def register(body: Profile, authorization: str = Header("")):
    key = identity(authorization)
    name = body.name.strip()
    if not name or any(unicodedata.category(c).startswith("C") for c in name):
        raise HTTPException(422, "請輸入有效的暱稱")
    with closing(connect()) as db, db:
        db.execute("""INSERT INTO players VALUES (?, ?)
                      ON CONFLICT(id) DO UPDATE SET name=excluded.name""", (key, name))
    return {"name": name}


Character = Literal["KAI", "JIM", "LEO", "NOVA", "REX", "YUKI", "ZED"]


class Boxer(BaseModel):
    character: Character
    cpu: Character
    rgba: str = Field(min_length=5464, max_length=5464)


def nickname(key):
    with closing(connect()) as db:
        row = db.execute("SELECT name FROM players WHERE id=?", (key,)).fetchone()
    return row["name"] if row else None


@router.get("/me/boxer")
def get_boxer(authorization: str = Header("")):
    key = identity(authorization)
    with closing(connect()) as db:
        row = db.execute("SELECT character, cpu, rgba FROM boxers WHERE player=?", (key,)).fetchone()
    if not row:
        return None
    return {**row, "rgba": base64.b64encode(row["rgba"]).decode("ascii")}


@router.put("/me/boxer")
def save_boxer(body: Boxer, authorization: str = Header("")):
    key = identity(authorization)
    # Fixed-size raw canvas pixels, including transparency. No image decoder needed.
    try:
        pixels = base64.b64decode(body.rgba, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(422, "無效的臉部資料") from exc
    if len(pixels) != 32 * 32 * 4:
        raise HTTPException(422, "臉部尺寸需為 32 × 32")
    with closing(connect()) as db, db:
        if not db.execute("SELECT 1 FROM players WHERE id=?", (key,)).fetchone():
            raise HTTPException(401, "請回大廳重新儲存暱稱")
        db.execute("""INSERT INTO boxers(player, character, cpu, rgba) VALUES (?, ?, ?, ?)
                      ON CONFLICT(player) DO UPDATE SET character=excluded.character,
                          cpu=excluded.cpu, rgba=excluded.rgba""", (key, body.character, body.cpu, pixels))
    return {"saved": True}


def save(mode, players, stats, match_id):
    with closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        for key in players:
            if not db.execute("SELECT 1 FROM players WHERE id=?", (key,)).fetchone():
                return "guest"
        played = time.time_ns() // 1_000_000
        for i, key in enumerate(players):
            row = stats[i]
            opponent = outcome = None
            if mode != "solo":
                opponent = players[1-i]
                # Online Dino podium breaks survival ties by physical coins, not score.
                fields = ("hp",) if mode == "boxing" else ("ticks", "coins")
                a, b = [tuple(s[k] for k in fields) for s in (row, stats[1-i])]
                outcome = "win" if a > b else "loss" if a < b else "draw"
            db.execute("""
                INSERT INTO results(match_id, player, opponent, played, mode, outcome,
                                    ticks, hp, thrown, landed, blocks, coins, bonus, revived, score)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (match_id, key, opponent, played, mode, outcome, row["ticks"],
                  row.get("hp"), row.get("thrown"), row.get("landed"), row.get("blocks"),
                  row.get("coins"), row.get("bonus"), row.get("revived"), row.get("score")))
    return "saved"


async def finish(mode, players, stats):
    if not all(players) or players[0] == players[1]:
        return "guest"
    try:
        return await asyncio.to_thread(save, mode, players, stats, uuid4().hex)
    except sqlite3.Error:
        logging.exception("Could not save completed %s round", mode)
        return "error"


class SoloStart(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    action: Literal["start"]


class SoloBlock(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    round_id: str = Field(pattern="^[a-f0-9]{32}$")
    frame: int
    inputs: list[int] = Field(max_length=CHUNK)
    final: bool


# One server-issued run per browser identity. As with rooms, a restart ends it.
solo_runs: dict[str, tuple[str, Race]] = {}
solo_lock = Lock()


@router.post("/dino/solo")
def solo(body: SoloStart | SoloBlock, authorization: str = Header("")):
    key = identity(authorization)
    if isinstance(body, SoloStart):
        if not nickname(key):
            raise HTTPException(401, "請回大廳重新儲存暱稱")
        with solo_lock:
            for owner, (_, race) in list(solo_runs.items()):
                if time.monotonic() - race.started > 86400:
                    del solo_runs[owner]
            if key not in solo_runs and len(solo_runs) >= 256:
                raise HTTPException(503, "計分服務忙碌")
            rid, race = uuid4().hex, Race()
            solo_runs[key] = rid, race
            return {"round_id": rid, "seed": race.seed, "drop_seed": race.drop_seed}
    with solo_lock:
        current = solo_runs.get(key)
        if not current or current[0] != body.round_id:
            raise HTTPException(409, "本局已失效，請重新開局")
        _, race = solo_runs.pop(key)
        if time.monotonic() - race.started > 86400:
            raise HTTPException(409, "本局已過期")
        try:
            race.advance(body.frame, body.inputs, body.final)
        except ValueError as exc:
            raise HTTPException(422, "對局驗證失敗") from exc
        if not body.final:
            solo_runs[key] = current
            return {"frame": race.frame}
    stats = race.stats()
    try:
        status = save("solo", [key], [stats], "solo-" + body.round_id)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(409, "這局已記錄") from exc
    if status == "guest":
        raise HTTPException(401, "請回大廳重新儲存暱稱")
    return {"score": stats["score"]}


Mode = Literal["boxing", "solo", "online"]
TOTALS = """count(*) games, sum(outcome='win') wins, sum(outcome='loss') losses,
            sum(outcome='draw') draws, sum(thrown) thrown, sum(landed) landed,
            sum(blocks) blocks, sum(CASE outcome WHEN 'win' THEN 3 WHEN 'draw' THEN 1 ELSE 0 END) points,
            max(ticks) best_ticks, max(score) best_score"""


def attach_avatars(db, rows):
    """Batch only the players visible on this page. Never return their keys or CPU choices."""
    keys = {row["avatar_key"] for row in rows if row["avatar_key"]}
    avatars = {}
    if keys:
        placeholders = ",".join("?" for _ in keys)
        for row in db.execute(f"SELECT player, character, rgba FROM boxers WHERE player IN ({placeholders})",
                              tuple(keys)):
            avatars[row["player"]] = {"character": row["character"],
                                     "rgba": base64.b64encode(row["rgba"]).decode("ascii")}
    for row in rows:
        row["avatar"] = avatars.get(row.pop("avatar_key"))


@router.get("/leaderboard")
def leaderboard(mode: Mode, by: Literal["time", "score"] = "time", authorization: str = Header("")):
    me = identity(authorization) if authorization else ""
    if mode == "boxing":
        query = f"""SELECT name, player AS avatar_key, player=? AS mine, {TOTALS}
                    FROM results JOIN players ON player=id WHERE mode=?
                    GROUP BY player ORDER BY points DESC, wins DESC, games ASC, player"""
    else:
        order = "ticks DESC, coins DESC, score DESC" if by == "time" else "score DESC, ticks DESC, coins DESC"
        query = f"""WITH ranked AS (
                        SELECT *, row_number() OVER (
                            PARTITION BY player ORDER BY {order}, played, match_id
                        ) AS pos FROM results WHERE mode=?
                    )
                    SELECT name, player AS avatar_key, player=? AS mine, ticks, coins, bonus, score, revived
                    FROM ranked JOIN players ON player=id WHERE pos=1
                    ORDER BY {order}, played, player"""
    args = (me, mode) if mode == "boxing" else (mode, me)
    with closing(connect()) as db:
        rows = [dict(row) for row in db.execute(query + " LIMIT 50", args)]
        attach_avatars(db, rows)
        return rows


@router.get("/me")
def history(mode: Mode, offset: int = Query(0, ge=0, le=10_000_000), authorization: str = Header("")):
    key = identity(authorization)
    with closing(connect()) as db:
        db.execute("BEGIN")
        profile = db.execute("SELECT name FROM players WHERE id=?", (key,)).fetchone()
        if not profile:
            raise HTTPException(401, "請回大廳重新儲存暱稱")
        summary = db.execute(f"SELECT {TOTALS} FROM results WHERE player=? AND mode=?", (key, mode)).fetchone()
        rows = db.execute("""
            SELECT r.played, p.name AS rival, r.opponent AS avatar_key, r.outcome, r.ticks, r.hp, r.thrown, r.landed,
                   r.blocks, r.coins, r.bonus, r.revived, r.score, other.hp AS rival_hp,
                   other.ticks AS rival_ticks, other.coins AS rival_coins
            FROM results r LEFT JOIN players p ON p.id=r.opponent
            LEFT JOIN results other ON other.player=r.opponent AND other.match_id=r.match_id
            WHERE r.player=? AND r.mode=? ORDER BY r.played DESC, r.rowid DESC LIMIT ? OFFSET ?
        """, (key, mode, PAGE, offset))
        history_rows = [dict(r) for r in rows]
        owner = {"name": profile["name"], "avatar_key": key}
        attach_avatars(db, [owner, *history_rows])
        return {**owner, "summary": dict(summary), "rows": history_rows}
