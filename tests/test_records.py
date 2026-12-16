"""Loopback-only integration tests. Never point these at a live database."""
import base64
import json
import socket
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import uvicorn
from websockets.sync.client import connect

from backend import records, rooms
from backend.main import app

A, B = "a" * 64, "b" * 64


def send(ws, kind, **data):
    ws.send(json.dumps({"type": kind, **data}))


def receive(ws, kind):
    while True:
        message = json.loads(ws.recv(timeout=4))
        if message["type"] == kind:
            return message
        if message["type"] == "error":
            raise AssertionError(message)


class RecordsTest(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(records, "DB", Path(tmp) / "test.db"))
        self.enterContext(patch.object(rooms, "COUNTDOWN", 0))
        self.enterContext(patch.object(rooms, "ROUND_SECONDS", 0.65))
        sock = self.enterContext(socket.socket())
        sock.bind(("127.0.0.1", 0))
        self.host = "127.0.0.1:" + str(sock.getsockname()[1])
        self.client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        thread = threading.Thread(target=self.server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 4)
        self.addCleanup(setattr, self.server, "should_exit", True)
        deadline = time.monotonic() + 4
        while not self.server.started:
            self.assertTrue(thread.is_alive() and time.monotonic() < deadline)
            time.sleep(.01)
        for token in (A, B):
            self.api("player", token, {"name": "同名"}, "PUT")

    def api(self, path, token=A, data=None, method="GET"):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = urllib.request.Request("http://" + self.host + "/api/" + path,
                                         json.dumps(data).encode() if data else None, headers, method=method)
        with self.client.open(request, timeout=4) as response:
            return json.load(response)

    def pair(self, game, second=B, names=None):
        url = "ws://" + self.host + "/ws/" + game
        a, b = [self.enterContext(connect(url)) for _ in range(2)]
        send(a, "create", token=A)
        send(b, "join", code=receive(a, "room")["code"], token=second)
        receive(b, "room")
        if game == "dino":
            send(a, "ready")
            send(b, "ready")
        for ws in (a, b):
            start = receive(ws, "start")
            if names:
                self.assertEqual(start["names"], names if ws is a else names[::-1])
        return a, b

    def test_profile_persists_across_rename_and_is_private(self):
        path = "me/boxer"
        pixels = base64.b64encode(bytes(range(256)) * 16).decode("ascii")
        body = dict(character="NOVA", cpu="YUKI", rgba=pixels)
        self.assertIsNone(self.api(path))
        self.api(path, A, body, "PUT")
        self.api("player", A, {"name": "測試甲"}, "PUT")
        records.initialize()
        self.assertEqual(self.api(path), body)
        self.assertIsNone(self.api(path, B))
        for change in (dict(character="UNKNOWN"), dict(rgba="!" * 5464), dict(rgba="A" * 5464)):
            with self.assertRaises(urllib.error.HTTPError) as exc:
                self.api(path, A, {**body, **change}, "PUT")
            exc.exception.close()
            self.assertEqual(exc.exception.code, 422)
        self.assertEqual(self.api(path), body)
        self.api(path, A, {**body, "cpu": "JIM"}, "PUT")
        self.assertEqual(self.api(path)["cpu"], "JIM")

    def test_registered_names_are_relative_to_each_seat(self):
        self.api("player", A, {"name": "測試甲"}, "PUT")
        self.api("player", B, {"name": "測試乙"}, "PUT")
        for game in ("boxing", "dino"):
            a, b = self.pair(game, names=["測試甲", "測試乙"])
            if game == "boxing":
                send(a, "character", character="NOVA")
                self.assertEqual(receive(b, "character")["character"], "NOVA")
            a.close()
            b.close()

    def test_history_and_boards_use_current_public_portrait(self):
        pixels = base64.b64encode(bytes(range(256)) * 16).decode("ascii")
        avatar = {"character": "NOVA", "rgba": pixels}
        self.api("me/boxer", A, {**avatar, "cpu": "JIM"}, "PUT")
        for mode in ("boxing", "online", "solo"):
            empty = self.api("me?mode=" + mode)
            self.assertEqual(empty["avatar"], avatar)
            self.assertEqual(empty["rows"], [])
        self.api("dino/solo", A, dict(round_id=uuid4().hex, ticks=11, coins=0,
                                      bonus=0, revived=False), "POST")
        for game in ("boxing", "dino"):
            a, b = self.pair(game)
            if game == "dino":
                for ws in (a, b):
                    send(ws, "dead", time=10, coins=1)
            receive(a, "over" if game == "dino" else "game_over")
            a.close()
            b.close()
        for mode in ("boxing", "online"):
            rival = self.api("me?mode=" + mode, B)
            self.assertIsNone(rival["avatar"])
            self.assertEqual(rival["rows"][0]["avatar"], avatar)
            self.assertNotIn(records.player_id(A), str(rival))
            self.assertIsNone(self.api("me?mode=" + mode)["rows"][0]["avatar"])
        revised = {"character": "YUKI", "rgba": base64.b64encode(bytes(4096)).decode("ascii")}
        self.api("me/boxer", A, {**revised, "cpu": "LEO"}, "PUT")
        for mode in ("boxing", "online", "solo"):
            for by in ("time", "score"):
                board = self.api(f"leaderboard?mode={mode}&by={by}", None)
                self.assertEqual([r["avatar"] for r in board if r["avatar"]], [revised])
                self.assertNotIn("avatar_key", str(board))
                self.assertNotIn(records.player_id(A), str(board))
        self.assertEqual(self.api("me?mode=boxing", B)["rows"][0]["avatar"], revised)

    def test_solo_best_round_per_metric_and_rename(self):
        for ticks, coins, bonus in [(110, 1, 0), (100, 9, 2)]:
            self.api("dino/solo", A, dict(round_id=uuid4().hex, ticks=ticks, coins=coins,
                                          bonus=bonus, revived=False), "POST")
        self.api("player", A, {"name": "改名"}, "PUT")
        records.initialize()
        best = self.api("leaderboard?mode=solo")
        self.assertEqual(len(best), 1)
        self.assertEqual((best[0]["name"], best[0]["ticks"], best[0]["score"]), ("改名", 110, 120))
        self.assertEqual(self.api("leaderboard?mode=solo&by=score")[0]["score"], 210)
        self.assertEqual(self.api("me?mode=solo")["summary"]["games"], 2)
        self.assertEqual(self.api("me?mode=solo", B)["rows"], [])
        self.assertEqual(self.api("leaderboard?mode=online"), [])

    def test_invalid_scores_and_duplicate_round(self):
        payload = dict(round_id=uuid4().hex, ticks=20, coins=52, bonus=2, revived=True)
        self.assertEqual(self.api("dino/solo", A, payload, "POST")["score"], 560)
        for changes, code in [({}, 409), ({"ticks": -1}, 422), ({"coins": 0}, 422),
                              ({"bonus": 53}, 422), ({"score": 999}, 422)]:
            with self.assertRaises(urllib.error.HTTPError) as exc:
                self.api("dino/solo", A, {**payload, **changes}, "POST")
            exc.exception.close()
            self.assertEqual(exc.exception.code, code)
        self.assertEqual(self.api("me?mode=solo")["summary"]["games"], 1)
        with self.assertRaises(urllib.error.HTTPError) as exc:
            self.api("me?mode=solo", None)
        exc.exception.close()
        self.assertEqual(exc.exception.code, 401)

    def test_boxing_win_draw_rematch_and_privacy(self):
        a, b = self.pair("boxing")
        send(a, "action", action="PUNCH_L")
        self.assertEqual(receive(a, "game_over")["record"], "saved")
        receive(b, "game_over")
        for ws in (a, b):
            send(ws, "rematch")
        receive(a, "game_over")
        board = self.api("leaderboard?mode=boxing")
        self.assertEqual([r["points"] for r in board], [4, 1])
        self.assertEqual([r["mine"] for r in board], [1, 0])
        self.assertNotIn(records.player_id(A), str(board))
        self.assertNotIn(A, str(board))
        self.assertEqual(self.api("me?mode=boxing", B)["rows"][1]["hp"], 90)
        self.assertEqual(self.api("me?mode=boxing")["summary"]["landed"], 1)

    def test_online_podium_and_replay(self):
        a, b = self.pair("dino")
        send(a, "dead", time=10, coins=0)
        send(a, "dead", time=100, coins=999)
        receive(b, "snap")
        send(b, "dead", time=9, coins=52, bonus=1, revived=True)
        self.assertEqual(receive(a, "over")["scores"], [100, 620])
        receive(b, "over")
        self.assertEqual(self.api("me?mode=online")["rows"][0]["outcome"], "win")
        self.assertEqual(self.api("me?mode=online", B)["rows"][0]["revived"], 1)
        self.assertEqual(self.api("leaderboard?mode=online&by=score")[0]["mine"], 0)
        for ws in (a, b):
            send(ws, "rematch")
        for ws in (a, b):
            receive(ws, "start")
            send(ws, "dead", time=15, coins=2, bonus=int(ws is b))
        receive(a, "over")
        summary = self.api("me?mode=online")["summary"]
        self.assertEqual((summary["games"], summary["draws"]), (2, 1))

    def test_incomplete_and_unranked(self):
        for game in ("boxing", "dino"):
            a, b = self.pair(game)
            if game == "dino":
                send(a, "dead", time=8, coins=10)
                receive(b, "snap")
            b.close()
            receive(a, "peer_left")
        for token in (None, A, "c" * 64):
            a, b = self.pair("dino", token)
            for ws in (a, b):
                send(ws, "dead", time=10, coins=1)
            self.assertEqual(receive(a, "over")["record"], "guest")
        for mode in ("online", "boxing"):
            self.assertEqual(self.api("leaderboard?mode=" + mode), [])
