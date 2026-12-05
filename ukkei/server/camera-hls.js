const master = "master_playlist.m3u8";
const resourcePattern = /^(?:master_playlist\.m3u8|playlist\.m3u8|init\.mp4|segment\/\d+(?:\.\d+)?\.m4s)$/;
const unavailable = (reason, upstreamStatus = null, status = 502) =>
  Object.assign(new Error("The camera video is unavailable."), {
    status, hlsReason: reason, upstreamStatus,
  });
const relativeResource = (value) => resourcePattern.test(value.replace(/^\.\//, ""));

export function createCameraHls({ env, resolveCamera, fetchImpl, WebSocketImpl }) {
  const origin = new URL(env.HA_BASE_URL).origin;
  const socketUrl = new URL("/api/websocket", origin);
  socketUrl.protocol = socketUrl.protocol === "https:" ? "wss:" : "ws:";

  async function open(signal) {
    const entity = await resolveCamera();
    const abortReason = () => signal.reason?.name === "TimeoutError" ? "websocket_timeout" : "cancelled";
    if (signal.aborted) throw unavailable(abortReason());
    if (!entity) throw unavailable("no_camera", null, 403);
    return new Promise((resolve, reject) => {
      let socket;
      try {
        socket = new WebSocketImpl(socketUrl);
      } catch {
        return reject(unavailable("websocket_connect"));
      }
      let phase = "auth_required";
      const finish = (path, reason) => {
        if (phase === "closed") return;
        phase = "closed";
        signal.removeEventListener("abort", abort);
        socket.close();
        if (path) resolve(path);
        else reject(unavailable(reason));
      };
      const abort = () => finish(undefined, abortReason());
      signal.addEventListener("abort", abort, { once: true });
      socket.addEventListener("close", () => finish(undefined, "websocket_closed"));
      socket.addEventListener("error", () => finish(undefined, "websocket_connect"));
      socket.addEventListener("message", ({ data }) => {
        if (phase === "closed") return;
        try {
          const message = JSON.parse(data);
          if (phase === "auth_required" && message.type === "auth_required") {
            phase = "auth_ok";
            socket.send(JSON.stringify({ type: "auth", access_token: env.HA_TOKEN }));
          } else if (phase === "auth_ok" && message.type === "auth_ok") {
            phase = "result";
            socket.send(JSON.stringify({
              id: 1, type: "camera/stream", entity_id: entity, format: "hls",
            }));
          } else if (phase === "result" && message.type === "result" && message.id === 1) {
            if (!message.success) return finish(undefined, "stream_rejected");
            const url = message.result?.url;
            return finish(
              typeof url === "string" &&
              /^\/api\/hls\/[a-f0-9]+\/master_playlist\.m3u8$/.test(url)
                ? url.slice(0, -master.length)
                : undefined,
              "invalid_stream_path",
            );
          } else if (message.type === "auth_invalid") {
            finish(undefined, "websocket_auth");
          }
        } catch {
          finish(undefined, "invalid_websocket_message");
        }
      });
    });
  }

  async function read(directory, resource, query, range, signal) {
    const url = new URL(directory + resource, origin);
    url.search = query;
    const playlist = resource.endsWith(".m3u8");
    let response;
    try {
      response = await fetchImpl(url.href, {
        redirect: "error",
        signal,
        ...(!playlist && /^bytes=\d+-\d*$/.test(range) ? { headers: { Range: range } } : {}),
      });
    } catch {
      throw unavailable(signal.reason?.name === "TimeoutError" ? "upstream_timeout" : "upstream_fetch");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw unavailable(
        "upstream_http", response.status,
        [400, 404, 416].includes(response.status) ? response.status : 502,
      );
    }
    if (!response.body) throw unavailable("empty_body", response.status);
    if (playlist) {
      let body;
      try {
        body = await response.text();
      } catch {
        throw unavailable(
          signal.reason?.name === "TimeoutError" ? "upstream_timeout" : "upstream_body",
          response.status,
        );
      }
      if (!body.startsWith("#EXTM3U\n") && !body.startsWith("#EXTM3U\r\n"))
        throw unavailable("invalid_playlist_header", response.status);
      const streamToken = directory.split("/")[3];
      if (body.includes(streamToken) || body.includes(origin) || body.includes(env.HA_TOKEN))
        throw unavailable("private_playlist_value", response.status);
      for (const line of body.split(/\r?\n/)) {
        const value = line.trim();
        if (!value) continue;
        if (!value.startsWith("#")) {
          if (!relativeResource(value)) throw unavailable("invalid_playlist_uri", response.status);
          continue;
        }
        for (const attr of value.matchAll(/\bURI\s*=\s*("([^"]*)"|[^,]*)/gi)) {
          if (!attr[2] || !relativeResource(attr[2]))
            throw unavailable("invalid_playlist_uri", response.status);
        }
      }
      return { status: 200, type: "application/vnd.apple.mpegurl", playlist: body };
    }
    const type = resource === "init.mp4" ? "video/mp4" : "video/iso.segment";
    const contentRange = response.headers.get("Content-Range");
    return {
      status: response.status,
      type,
      body: response.body,
      ...(response.status === 206 && /^bytes \d+-\d+\/\d+$/.test(contentRange)
        ? { contentRange }
        : {}),
    };
  }

  return { open, read };
}

export function hlsResource(path) {
  const match = /^\/api\/live\/camera\/hls\/([a-f0-9-]{36})\/(.+)$/.exec(path);
  if (match && resourcePattern.test(match[2]))
    return { view: match[1], resource: match[2], master: match[2] === master };
}
