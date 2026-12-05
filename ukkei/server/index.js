import { deskCommand, focusStatus } from "./desk.js";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve, extname, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { planRequest } from "../shared/demo-planner.js";
export { planRequest };
import { createHomeAssistant, LIGHT_ID } from "./home-assistant.js";
import { planLiveRequest } from "./live-planner.js";
import { createOwnerAuth } from "./owner-auth.js";
import { createCameraHls, hlsResource } from "./camera-hls.js";
import { createCameraWebRtc, isCameraView, isReceiveOnlyOffer } from "./camera-webrtc.js";
import { manualValidations } from "../shared/manual-controls.js";

const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

function logCameraFailure(phase, status, reason) {
  console.warn(JSON.stringify({ event: "ha_camera_failed", phase, status, reason }));
}

export function createServer({
  env = process.env, fetchImpl = fetch, WebSocketImpl = WebSocket,
} = {}) {
  const live = createHomeAssistant(env, fetchImpl, { discoverCamera: true });
  const auth = live ? createOwnerAuth(env.UKKEI_APP_PASSWORD) : null;
  const hls = live && createCameraHls({
    env, resolveCamera: live.resolveCamera, fetchImpl, WebSocketImpl,
  });
  const webRtc = live && createCameraWebRtc({
    env, resolveCamera: live.resolveCamera, WebSocketImpl,
  });
  const cameraStreams = new Map();
  return http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");
    const json = (status, data) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, "http://localhost");
      // Our HTTPS tunnel supplies the original scheme. Never serve a sign-in
      // form or accept credential/control POSTs through its plain HTTP entry.
      if (
        String(req.headers["x-forwarded-proto"] || "")
          .split(",")[0]
          .trim() === "http"
      ) {
        if (!["GET", "HEAD"].includes(req.method))
          return json(403, { error: "Use HTTPS to access this home." });
        const host = String(
          req.headers["x-forwarded-host"] || req.headers.host || "",
        )
          .split(",")[0]
          .trim();
        const target = new URL(`https://${host}`);
        if (
          target.host.toLowerCase() !== host.toLowerCase() ||
          target.username ||
          target.password ||
          target.pathname !== "/" ||
          target.search ||
          target.hash
        )
          return json(400, { error: "Invalid public hostname." });
        target.pathname = url.pathname;
        target.search = url.search;
        res.writeHead(308, { Location: target.href });
        return res.end();
      }
      if (url.pathname.startsWith("/cameras/")) {
        // The camera viewer is a browser-only demo, not a live bridge.
        res.setHeader(
          "Content-Security-Policy",
          [
            "default-src 'self'",
            "connect-src 'none'",
            "media-src 'none'",
            "frame-src 'none'",
            "object-src 'none'",
            "base-uri 'none'",
            "frame-ancestors 'self'",
            "form-action 'none'",
            "img-src 'self' data: blob:",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' https://fonts.gstatic.com",
          ].join("; "),
        );
      }
      if (url.pathname === "/api/health")
        return json(200, {
          ok: true,
          backend: live ? "home_assistant" : "mock",
          provider: "demo",
          liveEnabled: Boolean(live),
          authRequired: Boolean(auth),
          authenticated: auth ? auth.authorized(req) : false,
        });
      if (url.pathname.startsWith("/api/")) {
        if (req.headers.origin) {
          const originHost = new URL(req.headers.origin).host;
          const forwarded = String(req.headers["x-forwarded-host"] || "")
            .split(",")[0]
            .trim();
          if (originHost !== req.headers.host && originHost !== forwarded)
            return json(403, {
              error: "Cross-origin requests are not allowed.",
            });
        }
        if (
          live &&
          url.pathname.startsWith("/api/live/") &&
          !auth.authorized(req)
        )
          return json(401, {
            error: "Sign in with your home password to access Live.",
          });
        if (url.pathname === "/api/live/camera/webrtc/events" && req.method === "GET") {
          if (!webRtc) return json(403, { error: "Live mode is not configured." });
          const view = url.searchParams.get("view");
          if (!isCameraView(view)) return json(400, { error: "Invalid camera view." });
          const key = auth.sessionKey(req);
          if (cameraStreams.has(key))
            return json(409, { error: "This session is already streaming the camera." });
          const completion = Promise.withResolvers();
          let closed = false;
          let closing;
          const finish = () => {
            clearTimeout(closing);
            if (cameraStreams.get(key) === lease) cameraStreams.delete(key);
            completion.resolve();
          };
          const abort = () => {
            if (closed) return;
            closed = true;
            clearInterval(session);
            clearInterval(heartbeat);
            if (!res.destroyed) res.end();
            closing = setTimeout(finish, 2000);
            signaling.close();
          };
          const session = setInterval(() => {
            if (!auth.authorized(req)) abort();
          }, 1000);
          const heartbeat = setInterval(() => {
            res.write(": keepalive\n\n");
            if (res.writableLength > 262144) abort();
          }, 15000);
          const signaling = webRtc({
            emit: (payload) => {
              res.write(`data: ${payload}\n\n`);
              if (res.writableLength > 262144) abort();
            },
            abort, finish,
          });
          const lease = { kind: "webrtc", view, abort, finished: completion.promise, signaling };
          cameraStreams.set(key, lease);
          res.once("close", abort);
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "X-Accel-Buffering": "no",
          });
          res.write(": connected\n\n");
          void signaling.connect();
          return;
        }
        if (url.pathname === "/api/live/camera/player.js" && req.method === "GET") {
          if (!hls) return json(403, { error: "Live mode is not configured." });
          const player = await readFile(
            new URL("../node_modules/hls.js/dist/hls.light.mjs", import.meta.url),
          );
          res.writeHead(200, { "Content-Type": MIME[".js"] });
          return res.end(player);
        }
        if (url.pathname.startsWith("/api/live/camera/hls/") && req.method === "GET") {
          if (!hls) return json(403, { error: "Live mode is not configured." });
          const target = hlsResource(url.pathname);
          if (!target) return json(404, { error: "Not found." });
          const key = auth.sessionKey(req);
          let lease = cameraStreams.get(key);
          const starting = !lease && target.master;
          if (starting) {
            const controller = new AbortController();
            const completion = Promise.withResolvers();
            const requests = new Set();
            const release = () => {
              if (!controller.signal.aborted || requests.size) return;
              if (cameraStreams.get(key) === lease) cameraStreams.delete(key);
              completion.resolve();
            };
            const abort = () => {
              clearTimeout(idle);
              clearInterval(session);
              controller.abort();
              release();
            };
            let idle;
            const session = setInterval(() => {
              if (!auth.authorized(req)) abort();
            }, 1000);
            const directory = hls.open(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
              .catch((error) => {
                if (!controller.signal.aborted && error.hlsReason !== "no_camera")
                  logCameraFailure("stream_setup", null, error.hlsReason || "websocket_setup");
                throw error;
              });
            lease = {
              kind: "hls", view: target.view, controller, abort,
              directory,
              pauseIdle: () => clearTimeout(idle),
              resumeIdle: () => { idle = setTimeout(abort, 35000); },
              requests, release, finished: completion.promise,
            };
            cameraStreams.set(key, lease);
          }
          if (!lease) return json(404, { error: "The camera video is not open." });
          if (lease.kind !== "hls" || lease.view !== target.view || lease.controller.signal.aborted)
            return json(409, { error: "This session is already streaming the camera." });
          const request = new AbortController();
          const disconnect = () => {
            if (!res.writableFinished) {
              request.abort();
              if (starting) lease.abort();
            }
          };
          res.once("close", disconnect);
          lease.requests.add(request);
          lease.pauseIdle();
          const lifetime = AbortSignal.any([request.signal, lease.controller.signal]);
          let signal;
          let output;
          let upstreamBodyFailed = false;
          try {
            const directory = await lease.directory;
            lifetime.throwIfAborted();
            const timeout = target.resource === "playlist.m3u8" ? 15000 : 25000;
            signal = AbortSignal.any([lifetime, AbortSignal.timeout(timeout)]);
            output = await hls.read(directory, target.resource, url.search, req.headers.range, signal);
            signal.throwIfAborted();
            res.writeHead(output.status, {
              "Content-Type": output.type,
              "Cross-Origin-Resource-Policy": "same-origin",
              ...(output.contentRange ? { "Content-Range": output.contentRange } : {}),
            });
            if (output.playlist) res.end(output.playlist);
            else {
              const source = Readable.fromWeb(output.body);
              source.once("error", () => { upstreamBodyFailed = !signal.aborted && !res.destroyed; });
              await pipeline(source, res, { signal });
            }
          } catch (error) {
            if (upstreamBodyFailed || (signal && (!signal.aborted || signal.reason?.name === "TimeoutError"))) {
              logCameraFailure(
                target.master ? "master" : target.resource === "playlist.m3u8" ? "playlist" : "media",
                error.upstreamStatus ?? output?.status ?? null,
                error.hlsReason || (upstreamBodyFailed ? "upstream_body" : signal.aborted ? "upstream_timeout" : "upstream_response"),
              );
            }
            if (starting) lease.abort();
            if (!res.headersSent && !res.destroyed)
              return json(error.status || 502, { error: "The camera video is unavailable." });
          } finally {
            res.off("close", disconnect);
            lease.requests.delete(request);
            if (lease.controller.signal.aborted) lease.release();
            else if (!lease.requests.size) lease.resumeIdle();
          }
          return;
        }
        if (url.pathname === "/api/live/camera" && req.method === "GET") {
          if (!live?.camera)
            return json(403, { error: "The camera feed is not configured." });
          const format = url.searchParams.get("format");
          const id = url.searchParams.get("view");
          const key = auth.sessionKey(req);
          const active = cameraStreams.get(key);
          if (format === "status")
            return json(200, { active: Boolean(active?.kind === "mjpeg" && active.view === id) });
          const snapshot = format === "snapshot";
          if (!snapshot && active)
            return json(409, { error: "This session is already streaming the camera." });
          const controller = new AbortController();
          const abort = () => controller.abort();
          const disconnect = () => {
            if (!res.writableFinished) abort();
          };
          const timeout = setTimeout(() => controller.abort(new DOMException("Camera timed out", "TimeoutError")), 10000);
          const completion = snapshot ? null : Promise.withResolvers();
          if (completion)
            cameraStreams.set(key, { kind: "mjpeg", view: id, abort, finished: completion.promise });
          const session = setInterval(() => {
            if (!auth.authorized(req)) abort();
          }, 1000);
          res.once("close", disconnect);
          try {
            const { body, type } = await live.camera(snapshot, controller.signal);
            if (!snapshot) timeout.refresh();
            res.writeHead(200, {
              "Content-Type": type,
              "Cross-Origin-Resource-Policy": "same-origin",
            });
            const source = Readable.fromWeb(body);
            const stages = snapshot
              ? [source, res]
              : [source, new Transform({
                  transform(chunk, encoding, callback) {
                    timeout.refresh();
                    callback(null, chunk);
                  },
                }), res];
            await pipeline(stages, { signal: controller.signal });
          } catch (error) {
            if (error.status !== 403 && (!controller.signal.aborted || controller.signal.reason?.name === "TimeoutError")) {
              logCameraFailure(
                snapshot ? "snapshot" : "mjpeg",
                error.upstreamStatus ?? (res.headersSent ? 200 : null),
                error.cameraReason || (controller.signal.aborted ? "upstream_timeout" : "upstream_response"),
              );
            }
            if (!res.headersSent && !res.destroyed) throw error;
          } finally {
            clearTimeout(timeout);
            clearInterval(session);
            res.off("close", disconnect);
            if (completion) {
              cameraStreams.delete(key);
              completion.resolve();
            }
          }
          return;
        }
        if (url.pathname === "/api/desk/focus" && req.method === "GET")
          return json(200, await focusStatus());
        if (url.pathname === "/api/live/state" && req.method === "GET") {
          if (!live)
            return json(403, { error: "Live mode is not configured." });
          return json(200, {
            live: true,
            light: await live.state(),
            cameraEnabled: Boolean(await live.resolveCamera()),
          });
        }
        if (url.pathname === "/api/live/timer" && req.method === "GET") {
          if (!live)
            return json(403, { error: "Live mode is not configured." });
          return json(200, { timer: await live.timerState() });
        }
        if (req.method !== "POST")
          return json(405, { error: "Method not allowed." });
        if (
          ![
            "/api/chat",
            "/api/desk",
            "/api/desk/sync",
            "/api/live/chat",
            "/api/live/control",
            "/api/live/timer",
            "/api/live/camera/stop",
            "/api/live/camera/webrtc/offer",
            "/api/live/camera/webrtc/candidate",
            "/api/session/login",
            "/api/session/logout",
          ].includes(url.pathname) ||
          (url.pathname.startsWith("/api/live/") && !live)
        ) {
          return json(403, { error: "This connection is disabled." });
        }
        if (
          !String(req.headers["content-type"] || "").startsWith(
            "application/json",
          )
        )
          return json(415, { error: "Use application/json." });
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (Buffer.byteLength(raw) > 32768)
            return json(413, { error: "Request too large." });
        }
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return json(400, { error: "Invalid JSON." });
        }
        if (url.pathname === "/api/chat") return json(200, planRequest(body));
        if (url.pathname === "/api/desk") return json(200, await deskCommand(body));
        if (url.pathname === "/api/desk/sync") {
          // Called by the cat server when it presses the desk lamp red or white, so the bedroom SkyShade matches. Needs the shared secret.
          const want = process.env.CAT_TOKEN || "";
          const got = String(req.headers["x-cat-token"] || "");
          if (want.length < 24 || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want)))
            return json(403, { error: "Not allowed." });
          if (!live) return json(503, { error: "Live mode is not configured." });
          if (body?.color !== "red" && body?.color !== "white")
            return json(400, { error: "color must be red or white." });
          const call =
            body.color === "red"
              ? { tool: "light_set_color", arguments: { device_id: LIGHT_ID, color: "#FF0000" } }
              : { tool: "light_set_color_temp", arguments: { device_id: LIGHT_ID, kelvin: 4500 } };
          await live.run(() => live.execute(manualValidations(call)));
          return json(200, { ok: true, color: body.color });
        }
        if (url.pathname === "/api/session/login") {
          if (!auth)
            return json(403, { error: "Live mode is not configured." });
          return json(200, auth.login(req, res, body?.password));
        }
        if (url.pathname === "/api/session/logout") {
          if (!auth) return json(200, { ok: true, authenticated: false });
          cameraStreams.get(auth.sessionKey(req))?.abort();
          return json(200, auth.logout(req, res));
        }
        if (url.pathname === "/api/live/camera/stop") {
          const active = cameraStreams.get(auth.sessionKey(req));
          if (typeof body?.view === "string" && active?.view === body.view) {
            active.abort();
            await active.finished;
          }
          return json(200, { ok: true });
        }
        if (url.pathname === "/api/live/camera/webrtc/offer" ||
            url.pathname === "/api/live/camera/webrtc/candidate") {
          if (!auth.authorized(req)) return json(401, { error: "Sign in to access Live." });
          const active = cameraStreams.get(auth.sessionKey(req));
          if (active?.kind !== "webrtc" || active.view !== body?.view)
            return json(409, { error: "The WebRTC camera is not open." });
          const isOffer = url.pathname.endsWith("/offer");
          const candidate = body?.candidate;
          if (isOffer ? !isReceiveOnlyOffer(body.sdp) :
              typeof candidate?.candidate !== "string" || !/^candidate:[^\r\n]+$/.test(candidate.candidate))
            return json(400, { error: "Invalid camera signaling data." });
          try {
            const accepted = isOffer ? active.signaling.offer(body.sdp) : active.signaling.candidate({
              candidate: candidate.candidate,
              sdpMid: typeof candidate.sdpMid === "string" ? candidate.sdpMid : null,
              sdpMLineIndex: Number.isInteger(candidate.sdpMLineIndex) ? candidate.sdpMLineIndex : null,
              ...(typeof candidate.usernameFragment === "string" ? { usernameFragment: candidate.usernameFragment } : {}),
            });
            return json(accepted ? 200 : 409, { ok: accepted });
          } catch {
            active.abort();
            return json(502, { error: "Camera signaling failed." });
          }
        }
        return json(
          200,
          await live.run(async () => {
            if (url.pathname === "/api/live/timer") {
              return { timer: await live.timerControl(body) };
            }
            if (url.pathname === "/api/live/control") {
              const validations = manualValidations(body);
              return {
                ok: true,
                live: true,
                executed: true,
                light: await live.execute(validations),
              };
            }
            const light = await live.state();
            const plan = planLiveRequest(body, light);
            if (!plan.ok)
              return { ...plan, live: true, light, executed: false };
            const executed = plan.toolResults.length > 0;
            const actual = executed
              ? await live.execute(plan.toolResults.map((t) => t.validation))
              : light;
            return {
              ...plan,
              live: true,
              light: actual,
              executed,
              reply: executed
                ? "Command sent to your real bedroom SkyShade. Its current Home Assistant state is shown here."
                : plan.reply,
            };
          }),
        );
      }
      if (!["GET", "HEAD"].includes(req.method))
        return json(405, { error: "Method not allowed." });
      const path = resolve(
        PUBLIC,
        "." +
          decodeURIComponent(
            url.pathname === "/" ? "/index.html" : url.pathname,
          ),
      );
      if (!path.startsWith(PUBLIC.endsWith(sep) ? PUBLIC : PUBLIC + sep))
        return json(403, { error: "Not allowed." });
      const data = await readFile(path);
      res.writeHead(200, {
        "Content-Type": MIME[extname(path)] || "application/octet-stream",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch (error) {
      json(error.status || (error.code === "ENOENT" ? 404 : 500), {
        error: error.status
          ? error.message
          : error.code === "ENOENT"
            ? "Not found."
            : "Could not process this request.",
        ...(error.mayHaveChanged ? { mayHaveChanged: true } : {}),
        ...(error.code?.startsWith("HA_")
          ? { code: error.code, phase: error.phase }
          : {}),
      });
    }
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const port = Number(process.env.PORT || 4173);
  createServer().listen(port, "0.0.0.0", () =>
    console.log(`Ukkei ready on port ${port}`),
  );
}
