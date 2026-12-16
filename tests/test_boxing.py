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
        clock.return_value = 10.499
        match.act(0, "PUNCH_R")
        self.assertEqual(match.players[0]["thrown"], 1)
        clock.return_value = 10.5
        match.act(0, "PUNCH_R")
        self.assertEqual(match.players[0]["thrown"], 2)
        match.tick(.5)
        clock.return_value = 12
        match.act(0, "PUNCH_R")
        self.assertEqual(match.players[0]["thrown"], 3)

    def test_guard_cost_and_break(self):
        match = BoxingMatch()
        me, rival = match.players
        match.act(0, "GUARD")
        match.tick(.5)
        self.assertEqual(me["stamina"], 96)
        for remaining in (66, 36, 6, 0):
            match.hit(1)
            self.assertEqual(me["hp"], 100)
            self.assertEqual(me["stamina"], remaining)
            self.assertTrue(match.events[-1]["blocked"])
        self.assertEqual(me["blocks"], 4)
        self.assertEqual(rival["landed"], 0)
        self.assertFalse(me["guard"])
        self.assertTrue(me["exhausted"])
        match.hit(1)
        self.assertEqual(me["hp"], 90)
        self.assertFalse(match.events[-1]["blocked"])
        match.tick(.4)
        match.act(0, "GUARD")
        self.assertFalse(me["guard"])
        match.act(0, "IDLE")
        match.act(0, "GUARD")
        self.assertTrue(me["guard"])
