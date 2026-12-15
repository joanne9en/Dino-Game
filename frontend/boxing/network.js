// Supply an open /ws/boxing/{room_id}/{player_name} socket after matchmaking.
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
    if (event.type === "action" && ["GUARD", "IDLE"].includes(event.action)) {
      if (event.action === this.lastGuard) return true;
      this.lastGuard = event.action;
    }
    this.socket.send(JSON.stringify(event));
    return true;
  }

  // Only the server advances the remote clock and resolves hits.
  tick() {}

  dispose() {
    this.socket.removeEventListener("message", this.receive);
    this.socket.removeEventListener("close", this.disconnect);
  }
}
