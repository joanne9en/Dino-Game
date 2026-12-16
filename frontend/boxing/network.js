import { PUNCH_COOLDOWN_MS } from "../js/boxing_motion.js";
import { PUNCH_DURATION } from "./match.js";

// Supply the open /ws/boxing socket once both players are in the room.
// The server sends state.players in [self, opponent] order, using match.js units.
// Relay character and face_texture to the peer only. The PNG depicts the recipient.
// Transport ownership (connection, reconnection and closing) stays with the lobby.
export class RemoteMatch {
  nextPunchAt = 0;
  pendingPunch = null;

  // Resolve simultaneous left/right inputs together before sending either.
  requestPunch(action) {
    if (performance.now() < this.nextPunchAt) return false;
    if (this.pendingPunch) {
      if (this.pendingPunch !== action) this.pendingPunch = "cancelled";
      return false;
    }
    this.pendingPunch = action;
    this.punchFrame = requestAnimationFrame(() => {
      const punch = this.pendingPunch;
      this.pendingPunch = null;
      const me = this.state.players[0];
      if (punch === "cancelled" || this.socket.readyState !== 1 || this.state.over ||
          this.lastGuard === "GUARD" || me.exhausted || me.stamina < 10) return;
      this.socket.send(JSON.stringify({ type: "action", action: punch }));
      this.nextPunchAt = performance.now() + PUNCH_COOLDOWN_MS;
    });
    return true;
  }

  constructor(socket, initialState, onEvent) {
    this.socket = socket;
    this.state = initialState;
    this.receive = ({ data }) => {
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        return;
      }
      if (!event?.type) return;
      if (event.type === "state" || event.type === "game_over") {
        if (event.state?.players?.length !== 2) return;
        this.state = event.state;
      }
      onEvent(event);
    };
    this.disconnect = () => onEvent({ type: "disconnect" });
    socket.addEventListener("message", this.receive);
    socket.addEventListener("close", this.disconnect);
  }

  send(event) {
    if (this.socket.readyState !== 1) return false;
    if (event.type === "action" && ["PUNCH_L", "PUNCH_R"].includes(event.action)) {
      return this.requestPunch(event.action);
    }
    if (event.type === "rematch") this.lastGuard = undefined;
    if (event.type === "action" && ["GUARD", "IDLE"].includes(event.action)) {
      if (event.action === this.lastGuard) return true;
      this.lastGuard = event.action;
    }
    this.socket.send(JSON.stringify(event));
    return true;
  }

  // Only the server resolves hits. Between its 30 Hz snapshots, keep the
  // swing, hit flashes and clock moving locally so the animation stays smooth.
  tick(dt) {
    const state = this.state;
    if (state.over) return;
    state.remaining = Math.max(0, state.remaining - dt);
    for (const player of state.players) {
      player.hurt = Math.max(0, player.hurt - dt);
      player.block = Math.max(0, player.block - dt);
      if (player.punch) {
        player.punch.elapsed += dt;
        if (player.punch.elapsed >= PUNCH_DURATION) player.punch = null;
      }
    }
  }

  dispose() {
    if (this.pendingPunch) cancelAnimationFrame(this.punchFrame);
    this.socket.removeEventListener("message", this.receive);
    this.socket.removeEventListener("close", this.disconnect);
  }
}
