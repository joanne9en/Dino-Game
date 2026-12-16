import { PUNCH_DURATION } from "./match.js";

// Supply the open /ws/boxing socket once both players are in the room.
// The server sends state.players in [self, opponent] order, using match.js units.
// Relay character and face_texture to the peer only. The PNG depicts the recipient.
// Transport ownership (connection, reconnection and closing) stays with the lobby.
export class RemoteMatch {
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
    this.socket.removeEventListener("message", this.receive);
    this.socket.removeEventListener("close", this.disconnect);
  }
}
