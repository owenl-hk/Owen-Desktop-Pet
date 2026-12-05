export const isCameraView = (view) => typeof view === "string" && /^[a-f0-9-]{36}$/.test(view);

export function isReceiveOnlyOffer(sdp) {
  if (typeof sdp !== "string" || !/^v=0\r?\n/.test(sdp)) return false;
  const [, video, extra] = sdp.split(/^m=/m);
  return extra === undefined && video?.startsWith("video ") &&
    /^a=recvonly\r?$/m.test(video) && !/^a=send(?:only|recv)\r?$/m.test(video);
}

export function createCameraWebRtc({ env, resolveCamera, WebSocketImpl }) {
  const origin = new URL(env.HA_BASE_URL).origin;
  const socketUrl = new URL("/api/websocket", origin);
  socketUrl.protocol = socketUrl.protocol === "https:" ? "wss:" : "ws:";

  return function open({ emit, abort, finish }) {
    let socket;
    let entity;
    let configured = false;
    let offered = false;
    let sessionId;
    let closed = false;
    let nextId = 3;

    function send(message) {
      socket.send(JSON.stringify(message));
    }

    function forward(data) {
      const payload = JSON.stringify(data);
      if (payload.includes(env.HA_TOKEN) || payload.includes(origin) ||
          payload.includes(socketUrl.origin) || payload.length > 65536) {
        abort();
        return;
      }
      emit(payload);
    }

    async function connect() {
      try {
        entity = await resolveCamera();
        if (closed) return;
        if (!entity) return abort();
        socket = new WebSocketImpl(socketUrl);
        socket.addEventListener("close", () => {
          abort();
          finish();
        });
        socket.addEventListener("error", abort);
        socket.addEventListener("message", ({ data }) => {
          if (closed) return;
          try {
            const msg = JSON.parse(data);
            if (msg.type === "auth_required") {
              send({ type: "auth", access_token: env.HA_TOKEN });
            } else if (msg.type === "auth_ok") {
              send({ id: 1, type: "camera/webrtc/get_client_config", entity_id: entity });
            } else if (msg.type === "auth_invalid") {
              abort();
            } else if (msg.type === "result") {
              if (!msg.success) return abort();
              if (msg.id === 1) {
                configured = true;
                forward({
                  type: "config", configuration: msg.result?.configuration,
                });
              }
            } else if (msg.type === "event" && msg.id === 2 && offered) {
              const event = msg.event;
              if (event.type === "session" && typeof event.session_id === "string") {
                sessionId = event.session_id;
                forward({ type: "session" });
              } else if (event.type === "answer" && typeof event.answer === "string") {
                forward({ type: "answer", answer: event.answer });
              } else if (event.type === "candidate" && event.candidate) {
                forward({ type: "candidate", candidate: event.candidate });
              } else if (event.type === "error") {
                abort();
              }
            }
          } catch {
            abort();
          }
        });
      } catch {
        abort();
      }
    }

    return {
      connect,
      offer(sdp) {
        if (closed || !configured || offered) return false;
        offered = true;
        send({ id: 2, type: "camera/webrtc/offer", entity_id: entity, offer: sdp });
        return true;
      },
      candidate(candidate) {
        if (closed || !sessionId) return false;
        send({
          id: nextId++, type: "camera/webrtc/candidate", entity_id: entity,
          session_id: sessionId, candidate,
        });
        return true;
      },
      close() {
        if (closed) return;
        closed = true;
        if (!socket || socket.readyState === 3) return finish();
        try {
          if (offered && socket.readyState === 1)
            send({ id: nextId++, type: "unsubscribe_events", subscription: 2 });
        } finally {
          socket.close();
        }
      },
    };
  };
}
