"""Replay the browser's 10 ms steps. Only controls cross the scoring boundary."""
from dataclasses import dataclass, field
import secrets
import time

STEP = .01
CHUNK = 1000
LEVELS = ((0, 1.85, 2.15, .16), (15, 1.65, 1.95, .2), (30, 1.45, 1.7, .28),
          (60, 1.28, 1.48, .36), (90, 1.16, 1.32, .42))
POWERS = ("shield", "magnet", "star", "ice", "fog", "double")
MASK = 0xffffffff


def seeded(seed):
    # Same 32-bit arithmetic as seeded() in game.js.
    a = seed
    def draw():
        nonlocal a
        a = (a + 0x6d2b79f5) & MASK
        x = ((a ^ (a >> 15)) * (1 | a)) & MASK
        x ^= (x + (x ^ (x >> 7)) * (61 | x)) & MASK
        return (x ^ (x >> 14)) / 4294967296
    return draw


@dataclass
class Obstacle:
    kind: int
    x: float = 1170
    blocked: bool = False
    taken: set = field(default_factory=set)


class Race:
    def __init__(self, seed=None, countdown=0):
        self.online = seed is not None
        self.seed = seed if self.online else secrets.randbits(31)
        self.drop_seed = secrets.randbits(31)
        self.rand = seeded(self.seed)
        self.drop_rand = seeded(self.drop_seed)
        self.started = time.monotonic() + countdown
        self.frame = self.index = self.coins = self.bonus = 0
        self.t = self.survival = self.spawn = self.delay = self.offer = 0.
        self.y = self.v = 0.
        self.previous = -1
        self.items = []
        self.drop = None
        self.next_drop = 5
        self.until = dict(star=0, double=0, magnet=0, ice=0)
        self.shield = self.revived = self.duck = False
        self.alive = True

    def advance(self, end, inputs, final):
        """Absolute frame numbers prevent duplicate, skipped or reordered blocks."""
        if (type(end) is not int or not self.frame < end <= self.frame + CHUNK
                or end > (time.monotonic() - self.started + .25) * 100
                or (not final and end != self.frame + CHUNK)
                or type(inputs) is not list or len(inputs) > end - self.frame):
            raise ValueError("invalid interval")
        # Each integer encodes frame * 8 + flags (duck, jump, revive).
        pos = 0
        for _ in range(self.frame, end):
            if not self.alive and not self.offer:
                raise ValueError("race finished")
            flags = int(self.duck)
            if pos < len(inputs):
                action = inputs[pos]
                if type(action) is not int or not self.frame <= action // 8 < end:
                    raise ValueError("invalid control")
                if action // 8 == self.frame:
                    flags = action % 8
                    pos += 1
            self.control(flags)
            self.step()
            self.frame += 1
        if pos != len(inputs) or final != (not self.alive and not self.offer):
            raise ValueError("invalid finish")

    def control(self, flags):
        if flags & 4:
            if not self.offer > self.t or self.revived or self.coins < 52:
                raise ValueError("invalid revive")
            # Count gross coins for the leaderboard, even after paying for a revive.
            self.revived = self.alive = True
            self.offer = self.y = self.v = 0.
            self.until["star"] = self.t + 2
        self.duck = bool(flags & 1)
        if flags & 2:
            if not self.alive or self.y or self.v:
                raise ValueError("invalid jump")
            self.v = 890

    def obstacle(self):
        _, lo, hi, fly = next(level for level in reversed(LEVELS) if self.t >= level[0])
        if self.index < 2:
            kind = 0
        elif self.index == 2 or (self.previous != 2 and self.rand() < fly):
            kind = 2
        else:
            kind = (0, 1, 3, 4, 5)[int(self.rand() * 5)]
        self.previous = kind
        self.items.append(Obstacle(kind))
        self.index += 1
        self.spawn += 2.5 if self.index <= 2 else lo + self.rand() * (hi - lo)

    def pickup(self, distance):
        if self.drop:
            self.drop[1] -= distance
            if self.drop[1] < 0:
                self.drop = None
        if self.t + 1e-9 >= self.next_drop:
            x = next((x for x in (1000, 835, 1150, 680)
                      if all(abs(i.x + self.delay - x) > 155 for i in self.items)), 960)
            keys = POWERS if self.online else ("shield", "magnet", "star", "ice", "double")
            self.drop = [keys[int(self.drop_rand() * len(keys))], x]
            self.next_drop += 5 + self.drop_rand() * 5
        if self.alive and self.drop and abs(self.drop[1] - 240) < 55 and self.y < 128:
            key, _ = self.drop
            self.drop = None
            if key == "shield":
                self.shield = True
            elif key != "fog":  # Visual effect on the other lane only.
                self.until[key] = self.t + (5 if key in ("magnet", "double") else 3)

    def step(self):
        distance = (430 + 285 * min(1, self.t / 90)) * STEP
        self.t += STEP
        if self.t + 1e-9 >= self.spawn:
            self.obstacle()
        for item in self.items:
            item.x -= distance
        self.items = [i for i in self.items if i.x + self.delay > -150]
        if self.offer and self.offer <= self.t:
            self.offer = 0
            return
        drift = distance * .35 if self.until["ice"] > self.t else 0
        self.delay += drift
        self.pickup(distance - drift)
        if not self.alive:
            return
        self.survival += STEP
        self.v -= 2000 * STEP
        self.y = max(0, self.y + self.v * STEP)
        if not self.y:
            self.v = 0
        crouch = not self.y and self.duck
        k = .64 if self.online else 1
        for item in self.items:
            dx = item.x + self.delay - 240
            for j in (-1, 0, 1):
                if j in item.taken:
                    continue
                dist = abs(dx + j * 79)
                h = 28 if item.kind == 2 else 222 - 30 * j * j
                if ((self.until["magnet"] > self.t and dist < 260)
                        or (dist < 54 * k + 12 and self.y - 20 <= h <= self.y + (74 if crouch else 157))):
                    item.taken.add(j)
                    self.coins += 1
                    self.bonus += int(self.until["double"] > self.t)
            hit = (not crouch and self.y < 126 if item.kind == 2
                   else self.y < (82, 54, 0, 46, 61, 61)[item.kind])
            if not item.blocked and abs(dx) < k * 75 and hit:
                if self.shield or self.until["star"] > self.t:
                    item.blocked = True
                    if self.until["star"] <= self.t:
                        self.shield = False
                else:
                    self.alive = False
                    if not self.revived and self.coins >= 52:
                        self.offer = self.t + 5
                    break

    def stats(self):
        ticks = int(self.survival * 10)
        return dict(ticks=ticks, coins=self.coins, bonus=self.bonus, revived=self.revived,
                    score=ticks + (self.coins + self.bonus) * 10)
