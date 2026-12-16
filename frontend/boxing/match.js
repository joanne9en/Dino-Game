export const PUNCH_DURATION = 0.4;
export const IMPACT = 0.16;
const BLOCK_COST = 30;
const INPUT_BUFFER = 0.1;

export function advancePunch(player, dt) {
  const punch = player.punch;
  if (!punch) return false;
  const previous = punch.elapsed;
  punch.elapsed += dt;
  if (punch.elapsed >= PUNCH_DURATION) player.punch = null;
  return previous < IMPACT && punch.elapsed >= IMPACT;
}

// Adapter boundary: replace LocalMatch with a socket client implementing the same
// send(event), tick(seconds), state and onEvent contract. Only the host scores.
export function fighter() {
  return {
    hp: 100,
    stamina: 100,
    guard: false,
    exhausted: false,
    punch: null,
    windup: 0,
    hurt: 0,
    block: 0,
    thrown: 0,
    landed: 0,
    blocks: 0,
  };
}

function drainGuard(player, cost) {
  player.stamina = Math.max(0, player.stamina - cost);
  if (!player.stamina) {
    player.guard = false;
    player.exhausted = true;
  }
}

export class LocalMatch {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.state = {
      players: [fighter(), fighter()],
      remaining: 60,
      over: false,
    };
    this.nextMove = 1;
    this.guardTime = 0;
  }

  send(event) {
    if (event.type === "action") this.act(0, event.action);
    if (event.type === "character") this.character = event.character;
    if (event.type === "face_texture") this.face = event.png;
  }

  act(index, action) {
    const player = this.state.players[index];
    if (this.state.over) return;
    if (action === "IDLE") {
      player.guard = false;
      player.exhausted = false;
      return;
    }
    if (player.exhausted) return;
    if (action === "GUARD") {
      // A raised guard cancels a swing. An unlanded punch deals no damage.
      if (player.stamina > 0) {
        player.punch = null;
        player.guard = true;
      }
      return;
    }
    if (!["PUNCH_L", "PUNCH_R"].includes(action) || player.guard || player.stamina < 10) return;

    const current = player.punch;
    if (current) {
      // Finish retracting either hand before starting the next punch.
      if (current.elapsed >= PUNCH_DURATION - INPUT_BUFFER - 1e-9) current.next ??= action;
      return;
    }
    player.stamina -= 10;
    player.thrown++;
    player.punch = { action, elapsed: 0 };
  }

  hit(index) {
    const attacker = this.state.players[index];
    const target = this.state.players[1 - index];
    const blocked = target.guard;
    if (blocked) {
      drainGuard(target, BLOCK_COST);
      target.block = 0.23;
      target.blocks++;
    } else {
      target.hp = Math.max(0, target.hp - 10);
      target.hurt = 0.25;
      attacker.landed++;
    }
    this.onEvent({ type: "hit", attacker: index, blocked });
  }

  opponent(dt) {
    const cpu = this.state.players[1];
    if (cpu.windup > 0) {
      cpu.windup = Math.max(0, cpu.windup - dt);
      if (!cpu.windup) this.act(1, Math.random() < 0.5 ? "PUNCH_L" : "PUNCH_R");
    }
    if ((cpu.guard || cpu.exhausted) && (this.guardTime -= dt) <= 0) this.act(1, "IDLE");
    this.nextMove -= dt;
    if (this.nextMove > 0) return;
    this.nextMove = 1.1 + Math.random() * 1.1;
    if (Math.random() < 0.3) {
      this.guardTime = 0.9;
      this.act(1, "GUARD");
    } else cpu.windup = 0.5;
  }

  tick(dt) {
    const state = this.state;
    if (state.over) return;
    dt = Math.min(dt, state.remaining);
    this.opponent(dt);
    state.players.forEach((player, index) => {
      player.block = Math.max(0, player.block - dt);
      player.hurt = Math.max(0, player.hurt - dt);
      if (player.punch) {
        const swing = player.punch;
        const landed = advancePunch(player, dt);
        if (landed) this.hit(index);
        if (swing.next && !player.punch) {
          if (state.players[1 - index].hp > 0) this.act(index, swing.next);
        }
      } else if (player.guard) {
        drainGuard(player, dt * 8);
      } else if (!player.block) player.stamina = Math.min(100, player.stamina + dt * 15);
    });
    state.remaining -= dt;
    state.over = !state.remaining || state.players.some((p) => !p.hp);
    if (state.over) this.onEvent({ type: "game_over", state });
  }
}
