import unittest
from unittest.mock import patch

from backend.rooms import BoxingMatch


class OnlinePunchTest(unittest.TestCase):
    @patch("backend.rooms.time.monotonic")
    def test_shared_cooldown(self, clock):
        match = BoxingMatch()
        clock.return_value = 10
        match.act(0, "PUNCH_L")
        match.act(1, "PUNCH_R")
        match.tick(.35)
        clock.return_value = 10.35
        match.act(0, "PUNCH_R")
        match.tick(.1)
        self.assertEqual([p["thrown"] for p in match.players], [1, 1])
        match.act(0, "GUARD")
        match.act(0, "IDLE")
        clock.return_value = 10.699
        match.act(0, "PUNCH_R")
        self.assertEqual(match.players[0]["thrown"], 1)
        clock.return_value = 10.7
        match.act(0, "PUNCH_R")
        self.assertEqual(match.players[0]["thrown"], 2)
        match.tick(.5)
        clock.return_value = 12
        match.act(0, "PUNCH_R")
        self.assertEqual(match.players[0]["thrown"], 3)
