import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createServer } from "../server/index.js";
import { playCameraWebRtc } from "../public/camera-webrtc.js";

const env = {
  DEVICE_BACKEND: "home_assistant",
  HA_BASE_URL: "http://ha.example.test:8123",
  HA_TOKEN: "fake-ha-token",
  HA_CAMERA_ENTITY: "camera.cam720",
  UKKEI_APP_PASSWORD: "fake-owner-password",
};
const endpoint = "/api/live/camera/webrtc";
const view = "a8c3007e-e54f-45c6-84a7-0f3a4ed32a34";
const sdp = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n";
const candidate = { candidate: "candidate:fake", sdpMid: "0", sdpMLineIndex: 0 };
const configuration = { iceServers: [{ urls: "stun:stun.example.test" }] };

test("WebRTC signaling is owner-only, pinned, exclusive, and unsubscribes on stop, disconnect and logout", { timeout: 6000 }, async (t) => {
  const sockets = [];
  class Socket extends EventTarget {
    readyState = 1;
    commands = [];
    constructor(url) {
      super();
      assert.equal(url.href, "ws://ha.example.test:8123/api/websocket");
      sockets.push(this);
      this.message({ type: "auth_required" });
    }
    message(data) {
      queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) })));
    }
    send(raw) {
      const msg = JSON.parse(raw);
      this.commands.push(msg);
      if (msg.type === "auth") this.message({ type: "auth_ok" });
      if (msg.type.endsWith("/get_client_config"))
        this.message({ type: "result", id: msg.id, success: true, result: { configuration, token: env.HA_TOKEN } });
      if (msg.type === "camera/stream")
        this.message({ type: "result", id: msg.id, success: true, result: { url: "/api/hls/abcdef/master_playlist.m3u8" } });
      if (msg.type.endsWith("/offer")) {
        this.message({ type: "result", id: msg.id, success: true });
        for (const event of [
          { type: "session", session_id: "private-ha-session" },
          { type: "candidate", candidate },
          { type: "answer", answer: sdp },
        ]) this.message({ type: "event", id: msg.id, event });
      }
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
    }
  }
  const server = createServer({ env, WebSocketImpl: Socket, fetchImpl: async (url) => {
    assert.match(url, /\/api\/hls\/abcdef\/master_playlist\.m3u8$/);
    return new Response("#EXTM3U\nplaylist.m3u8\n");
  } });
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const path = `${endpoint}/events?view=${view}`;
  const get = (route, cookie = "") => fetch(base + route, { headers: { Cookie: cookie } });
  const post = (route, body, cookie = "") => fetch(base + route, {
    method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal((await get(path)).status, 401);
  assert.equal((await post(endpoint + "/offer", { view, sdp })).status, 401);
  assert.equal((await post(endpoint + "/candidate", { view, candidate })).status, 401);
  assert.equal(sockets.length, 0);
  const login = await post("/api/session/login", { password: env.UKKEI_APP_PASSWORD });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const master = `/api/live/camera/hls/${view}/master_playlist.m3u8`;
  async function start() {
    const response = await get(path, cookie);
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    async function next() {
      while (!buffer.includes("\n\n")) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false);
        buffer += chunk.value;
      }
      const end = buffer.indexOf("\n\n");
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (line.startsWith(":")) return next();
      return JSON.parse(line.slice(6));
    }
    assert.deepEqual(await next(), { type: "config", configuration });
    assert.equal((await get(path, cookie)).status, 409);
    assert.equal((await get(master, cookie)).status, 409);
    assert.equal((await post(endpoint + "/candidate", { view, candidate }, cookie)).status, 409);
    assert.equal((await post(endpoint + "/offer", { view, sdp: sdp.replace("recvonly", "sendrecv") }, cookie)).status, 400);
    assert.equal((await post(endpoint + "/offer", { view, sdp, entity_id: "camera.other" }, cookie)).status, 200);
    assert.deepEqual(await next(), { type: "session" });
    assert.deepEqual(await next(), { type: "candidate", candidate });
    assert.deepEqual(await next(), { type: "answer", answer: sdp });
    assert.equal((await post(endpoint + "/candidate", { view, candidate }, cookie)).status, 200);
    assert.deepEqual(sockets.at(-1).commands, [
      { type: "auth", access_token: env.HA_TOKEN },
      { id: 1, type: "camera/webrtc/get_client_config", entity_id: env.HA_CAMERA_ENTITY },
      { id: 2, type: "camera/webrtc/offer", entity_id: env.HA_CAMERA_ENTITY, offer: sdp },
      { id: 3, type: "camera/webrtc/candidate", entity_id: env.HA_CAMERA_ENTITY, session_id: "private-ha-session", candidate },
    ]);
    return reader;
  }
  for (const end of ["stop", "disconnect", "logout"]) {
    const reader = await start();
    const socket = sockets.at(-1);
    const closed = new Promise((resolve) => socket.addEventListener("close", resolve, { once: true }));
    if (end === "disconnect") await reader.cancel();
    else if (end === "stop") assert.equal((await post("/api/live/camera/stop", { view }, cookie)).status, 200);
    else assert.equal((await post("/api/session/logout", {}, cookie)).status, 200);
    await closed;
    assert.deepEqual(socket.commands.at(-1), { id: 4, type: "unsubscribe_events", subscription: 2 });
    if (end !== "disconnect") assert.equal((await reader.read()).done, true);
    if (end === "stop") {
      const fallback = await get(master, cookie);
      assert.equal(fallback.status, 200);
      assert.equal(await fallback.text(), "#EXTM3U\nplaylist.m3u8\n");
      assert.equal((await post("/api/live/camera/stop", { view }, cookie)).status, 200);
    }
  }
  assert.equal((await get(path, cookie)).status, 401);
});

function playback(t, { frameCallbacks = true, visibility = false } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const warn = t.mock.method(console, "warn", () => {});
  const posts = [], added = [];
  let peer, events, frame;
  const inbound = { type: "inbound-rtp", kind: "video", framesDecoded: 0 };
  const receiver = { getStats: async () => new Map([["inbound", inbound]]) };
  let observer, visibilityChanged = () => {};
  class Observer {
    constructor(callback) { visibilityChanged = callback; observer = this; }
    observe(target) { assert.equal(target, video); }
    disconnect() { this.disconnected = true; }
  }
  const document = Object.assign(new EventTarget(), { hidden: false });
  class Peer {
    constructor(config) { this.config = config; peer = this; }
    addTransceiver(kind, options) { this.transceiver = { kind, ...options }; }
    async createOffer() { return { type: "offer", sdp }; }
    async setLocalDescription() {
      this.onicecandidate({ candidate: { candidate: candidate.candidate, toJSON: () => candidate } });
    }
    async setRemoteDescription(answer) { this.remoteDescription = answer; }
    async addIceCandidate(value) { added.push(value); }
    close() { this.closed = true; }
  }
  class Events {
    constructor(url) { this.url = url; events = this; }
    close() { this.closed = true; }
    message(data) { this.onmessage({ data: JSON.stringify(data) }); }
  }
  const video = Object.assign(new EventTarget(), {
    readyState: 0, currentTime: 0, ownerDocument: document,
    ...(frameCallbacks ? {
      requestVideoFrameCallback: (callback) => { frame = callback; return 1; },
      cancelVideoFrameCallback: () => { frame = undefined; },
    } : {}),
  });
  const onFailure = t.mock.fn(), onPlaying = t.mock.fn();
  const stop = playCameraWebRtc({
    video, view, Peer, Events, onFailure, onPlaying,
    Observer: visibility ? Observer : undefined,
    fetchImpl: async (url, options) => {
      posts.push([url, JSON.parse(options.body)]);
      return { ok: true };
    },
  });
  t.after(stop);
  const track = (event = {}) => peer.ontrack({ track: { kind: "video" }, streams: [{}], receiver, ...event });
  return { get peer() { return peer; }, get events() { return events; }, video, inbound, track,
    get observer() { return observer; }, document, stop,
    setVisible: (isIntersecting) => visibilityChanged([{ isIntersecting }]),
    warn, posts, added, onPlaying, onFailure, frame: () => frame() };
}

test("WebRTC negotiates receive-only and reports playback only after a frame; ICE disconnect triggers fallback", async (t) => {
  const f = playback(t);
  await setImmediate();
  assert.equal(f.events.url, `${endpoint}/events?view=${view}`);
  f.events.message({ type: "config", configuration });
  await setImmediate();
  assert.deepEqual(f.peer.config, configuration);
  assert.deepEqual(f.peer.transceiver, { kind: "video", direction: "recvonly" });
  assert.deepEqual(f.posts, [[endpoint + "/offer", { view, sdp }]]);
  f.events.message({ type: "candidate", candidate });
  f.events.message({ type: "session" });
  f.events.message({ type: "answer", answer: sdp });
  await setImmediate();
  assert.deepEqual(f.posts.at(-1), [endpoint + "/candidate", { view, candidate }]);
  assert.deepEqual(f.added, [candidate]);
  f.track();
  assert.equal(f.onPlaying.mock.callCount(), 0);
  f.video.readyState = 2;
  f.frame();
  t.mock.timers.tick(3000);
  f.frame();
  t.mock.timers.tick(3001);
  assert.equal(f.onPlaying.mock.callCount(), 1);
  assert.equal(f.onFailure.mock.callCount(), 0);
  f.peer.iceConnectionState = "disconnected";
  f.peer.oniceconnectionstatechange();
  assert.equal(f.onFailure.mock.callCount(), 1);
  assert.equal(f.peer.closed, true);
  assert.equal(f.events.closed, true);
  assert.deepEqual(f.warn.mock.calls[0].arguments[1], { reason: "iceDisconnected" });
});

test("a WebRTC connection without a decoded frame falls back after six seconds", async (t) => {
  const f = playback(t);
  await setImmediate();
  f.events.message({ type: "config", configuration });
  await setImmediate();
  f.track();
  t.mock.timers.tick(5999);
  assert.equal(f.onFailure.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(f.onFailure.mock.callCount(), 1);
  assert.equal(f.video.srcObject, null);
  assert.equal(f.peer.closed, true);
  assert.deepEqual(f.warn.mock.calls[0].arguments[1], { reason: "firstFrameTimeout" });
});

for (const frameCallbacks of [true, false]) {
  test(`offscreen autoplay does not cause WebRTC fallback before scrolling into view (frame callbacks: ${frameCallbacks})`, async (t) => {
    const f = playback(t, { frameCallbacks, visibility: true });
    await setImmediate();
    f.events.message({ type: "config", configuration });
    await setImmediate();
    f.track();
    f.setVisible(false);
    t.mock.timers.tick(60000);
    assert.equal(f.onFailure.mock.callCount(), 0);
    assert.equal(f.onPlaying.mock.callCount(), 0);
    assert.equal(f.peer.closed, undefined);
    f.setVisible(true);
    t.mock.timers.tick(5999);
    assert.equal(f.onFailure.mock.callCount(), 0);
    f.video.readyState = 2;
    if (frameCallbacks) f.frame();
    else f.video.dispatchEvent(new Event("playing"));
    assert.equal(f.onPlaying.mock.callCount(), 1);
    assert.equal(f.onFailure.mock.callCount(), 0);
    f.stop();
    assert.equal(f.observer.disconnected, true);
    f.setVisible(true);
    f.document.dispatchEvent(new Event("visibilitychange"));
    t.mock.timers.tick(6000);
    assert.equal(f.onFailure.mock.callCount(), 0);
  });
}

for (const suspension of ["offscreen", "hidden tab"]) {
  test(`WebRTC ignores ${suspension} pauses but detects a genuine visible stall after returning`, async (t) => {
    const f = playback(t, { visibility: true });
    await setImmediate();
    f.events.message({ type: "config", configuration });
    await setImmediate();
    f.track();
    f.setVisible(true);
    f.video.readyState = 2;
    f.frame();
    t.mock.timers.tick(2000);
    const setVisible = (visible) => {
      if (suspension === "offscreen") f.setVisible(visible);
      else {
        f.document.hidden = !visible;
        f.document.dispatchEvent(new Event("visibilitychange"));
      }
    };
    setVisible(false);
    t.mock.timers.tick(60000);
    assert.equal(f.onFailure.mock.callCount(), 0);
    setVisible(true);
    t.mock.timers.tick(5999);
    assert.equal(f.onFailure.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.equal(f.onFailure.mock.callCount(), 1);
    assert.equal(f.peer.closed, true);
    assert.equal(f.events.closed, true);
    assert.deepEqual(f.warn.mock.calls[0].arguments[1], { reason: "stalled" });
  });
}

for (const frameCallbacks of [true, false]) {
  const progress = frameCallbacks ? "presented frames" : "decoded frames";
  test(`WebRTC falls back after ${progress} stall even when ICE stays connected`, async (t) => {
    const f = playback(t, { frameCallbacks });
    await setImmediate();
    f.events.message({ type: "config", configuration });
    await setImmediate();
    f.peer.iceConnectionState = "connected";
    f.track();
    f.video.readyState = 2;
    if (frameCallbacks) f.frame();
    else f.video.dispatchEvent(new Event("playing"));
    t.mock.timers.tick(3000);
    if (frameCallbacks) f.frame();
    else {
      f.inbound.framesDecoded = 90;
      await setImmediate();
    }
    for (let elapsed = 0; elapsed < 5999; elapsed += 1000) {
      f.video.currentTime += 1;
      f.video.dispatchEvent(new Event("timeupdate"));
      t.mock.timers.tick(Math.min(1000, 5999 - elapsed));
      await setImmediate();
    }
    assert.equal(f.onPlaying.mock.callCount(), 1);
    assert.equal(f.onFailure.mock.callCount(), 0);
    assert.equal(f.peer.closed, undefined);
    assert.equal(f.events.closed, undefined);
    t.mock.timers.tick(1);
    assert.equal(f.onFailure.mock.callCount(), 1);
    assert.equal(f.peer.closed, true);
    assert.equal(f.events.closed, true);
    assert.equal(f.video.srcObject, null);
    assert.deepEqual(f.warn.mock.calls[0].arguments[1], { reason: "stalled" });
    t.mock.timers.tick(6000);
    assert.equal(f.onFailure.mock.callCount(), 1);
  });
}
