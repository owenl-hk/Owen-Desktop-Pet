import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "../server/index.js";

const env = {
  DEVICE_BACKEND: "home_assistant",
  HA_BASE_URL: "http://ha.example.test:8123",
  HA_TOKEN: "fake-ha-token",
  HA_CAMERA_ENTITY: "camera.cam720",
  UKKEI_APP_PASSWORD: "fake-owner-password",
};
const token = "a".repeat(64);
const view = "a8c3007e-e54f-45c6-84a7-0f3a4ed32a34";
const dir = `/api/live/camera/hls/${view}/`;
const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000,CODECS=\"hvc1\"\nplaylist.m3u8\n";
const playlist = '#EXTM3U\n#EXT-X-PART-INF:PART-TARGET=0.4\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-PART:DURATION=0.4,URI="./segment/12.0.m4s"\n./segment/12.m4s\n#EXT-X-PRELOAD-HINT:TYPE=PART,URI="./segment/13.0.m4s"\n';

async function fixture(t) {
  const sockets = [], requests = [];
  let nextPlaylist = playlist;
  let nextUrl = `/api/hls/${token}/master_playlist.m3u8`;
  class FakeWebSocket extends EventTarget {
    constructor(url) {
      super();
      assert.equal(url.href, "ws://ha.example.test:8123/api/websocket");
      this.commands = [];
      sockets.push(this);
      queueMicrotask(() => this.message({ type: "auth_required" }));
    }
    message(data) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
    }
    send(raw) {
      const command = JSON.parse(raw);
      this.commands.push(command);
      queueMicrotask(() => this.message(command.type === "auth" ? { type: "auth_ok" } : {
        type: "result", id: 1, success: true, result: { url: nextUrl },
      }));
    }
    close() {
      this.closed = true;
    }
  }
  const server = createServer({
    env, WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, env.HA_BASE_URL);
      assert.ok(parsed.pathname.startsWith(`/api/hls/${token}/`));
      assert.equal(options.redirect, "error");
      assert.equal(options.headers?.Authorization, undefined);
      requests.push({ url: parsed, signal: options.signal });
      if (parsed.pathname.endsWith("master_playlist.m3u8")) return new Response(master);
      if (parsed.pathname.endsWith("playlist.m3u8"))
        return typeof nextPlaylist === "function" ? nextPlaylist(parsed, options) : new Response(nextPlaylist);
      if (parsed.pathname.endsWith("init.mp4") || parsed.pathname.endsWith("12.m4s"))
        return new Response(new Uint8Array([1, 2, 3]));
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([4, 5, 6]));
        },
      }));
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, cookie) => fetch(base + path, { headers: { Cookie: cookie ?? "" } });
  const post = (path, body, cookie) => fetch(base + path, {
    method: "POST", headers: { Cookie: cookie ?? "", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  async function login() {
    const result = await post("/api/session/login", { password: env.UKKEI_APP_PASSWORD });
    return result.headers.get("set-cookie").split(";")[0];
  }
  return { get, post, login, sockets, requests,
    replacePlaylist: (value) => { nextPlaylist = value; },
    replaceUrl: (value) => { nextUrl = value; },
  };
}

test("owner-only HLS uses one authenticated HA socket and preserves relative media URIs", async (t) => {
  const f = await fixture(t);
  for (const path of ["/api/live/camera/player.js", dir + "master_playlist.m3u8", dir + "init.mp4"])
    assert.equal((await f.get(path)).status, 401);
  assert.equal(f.sockets.length, 0);
  assert.equal(f.requests.length, 0);
  const cookie = await f.login();
  const module = await f.get("/api/live/camera/player.js", cookie);
  assert.equal(module.status, 200);
  assert.match(module.headers.get("content-type"), /javascript/);
  await module.body.cancel();
  assert.equal((await f.get(dir + "init.mp4", cookie)).status, 404);
  const main = await f.get(dir + "master_playlist.m3u8", cookie);
  assert.equal(main.headers.get("content-type"), "application/vnd.apple.mpegurl");
  assert.equal(main.headers.get("cache-control"), "no-store");
  assert.equal(await main.text(), master);
  assert.deepEqual(f.sockets[0].commands, [
    { type: "auth", access_token: env.HA_TOKEN },
    { id: 1, type: "camera/stream", entity_id: env.HA_CAMERA_ENTITY, format: "hls" },
  ]);
  assert.equal(f.sockets[0].closed, true);
  const query = "?_HLS_msn=12&_HLS_part=0&_HLS_skip=v2&fixture=a%2Bb";
  const media = await f.get(dir + "playlist.m3u8" + query, cookie);
  assert.equal(await media.text(), playlist);
  assert.equal(f.requests.at(-1).url.search, query);
  for (const name of ["init.mp4", "segment/12.m4s"]) {
    const data = await f.get(dir + name, cookie);
    assert.deepEqual([...new Uint8Array(await data.arrayBuffer())], [1, 2, 3]);
  }
  assert.equal((await f.get("/api/live/camera?view=another", cookie)).status, 409);
  assert.equal((await f.get(dir + "%2e%2e%2fprivate.m3u8", cookie)).status, 404);
  assert.equal(f.sockets.length, 1);
  f.replacePlaylist('#EXTM3U\n#EXT-X-MAP:URI="https://elsewhere.invalid/init.mp4"\n');
  const unsafe = await f.get(dir + "playlist.m3u8", cookie);
  assert.equal(unsafe.status, 502);
  assert.doesNotMatch(await unsafe.text(), /elsewhere|ha\.example|fake-ha-token/);
  await f.post("/api/live/camera/stop", { view }, cookie);
});

test("a held LL-HLS reload keeps its lease and logs one sanitized line for each upstream failure", { timeout: 20000 }, async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const f = await fixture(t);
  const cookie = await f.login();
  await (await f.get(dir + "master_playlist.m3u8", cookie)).text();
  f.replacePlaylist(async (url, { signal }) => {
    await delay(url.searchParams.get("_HLS_msn") === "14" ? 18000 : 11000, undefined, { signal });
    return new Response(playlist);
  });
  const timedOut = f.get(dir + "playlist.m3u8?_HLS_msn=14&_HLS_part=0", cookie);
  const held = await f.get(dir + "playlist.m3u8?_HLS_msn=13&_HLS_part=0", cookie);
  assert.equal(held.status, 200);
  assert.equal(await held.text(), playlist);
  assert.equal((await f.get(dir + "init.mp4", cookie)).status, 200);
  assert.equal(f.sockets.length, 1);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal((await timedOut).status, 502);

  f.replacePlaylist(() => new Response(`${env.HA_TOKEN} ${token}`, { status: 503 }));
  assert.equal((await f.get(dir + "playlist.m3u8", cookie)).status, 502);
  f.replacePlaylist(`#EXTM3U\n# ${env.HA_TOKEN}\n`);
  assert.equal((await f.get(dir + "playlist.m3u8", cookie)).status, 502);
  assert.equal(warn.mock.callCount(), 3);
  const lines = warn.mock.calls.map(({ arguments: [line] }) => line);
  for (const line of lines) {
    for (const secret of [env.HA_TOKEN, token, env.HA_BASE_URL])
      assert.ok(!line.includes(secret));
  }
  assert.deepEqual(lines.map(JSON.parse), [
    { event: "ha_camera_failed", phase: "playlist", status: null, reason: "upstream_timeout" },
    { event: "ha_camera_failed", phase: "playlist", status: 503, reason: "upstream_http" },
    { event: "ha_camera_failed", phase: "playlist", status: 200, reason: "private_playlist_value" },
  ]);
  await f.post("/api/live/camera/stop", { view }, cookie);
});

test("bad HA WebSocket URLs stay private and do not leave a stale lease", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const f = await fixture(t);
  const cookie = await f.login();
  f.replaceUrl(`https://elsewhere.invalid/api/hls/${token}/master_playlist.m3u8`);
  const rejected = await f.get(dir + "master_playlist.m3u8", cookie);
  assert.equal(rejected.status, 502);
  assert.doesNotMatch(await rejected.text(), /elsewhere|ha\.example|fake-ha-token/);
  assert.equal(f.requests.length, 0);
  assert.deepEqual(warn.mock.calls.map(({ arguments: [line] }) => JSON.parse(line)), [
    { event: "ha_camera_failed", phase: "stream_setup", status: null, reason: "invalid_stream_path" },
  ]);
  f.replaceUrl(`/api/hls/${token}/master_playlist.m3u8`);
  assert.equal(await (await f.get(dir + "master_playlist.m3u8", cookie)).text(), master);
  await f.post("/api/live/camera/stop", { view }, cookie);
});

test("HLS disconnect, explicit stop and logout cancel outstanding upstream parts", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const cookie = await f.login();
  const start = async () => assert.equal(await (await f.get(dir + "master_playlist.m3u8", cookie)).text(), master);
  const part = async () => {
    const result = await f.get(dir + "segment/12.0.m4s", cookie);
    assert.equal(result.headers.get("content-type"), "video/iso.segment");
    const reader = result.body.getReader();
    assert.deepEqual([...(await reader.read()).value], [4, 5, 6]);
    return { reader, signal: f.requests.at(-1).signal };
  };
  await start();
  const disconnected = await part();
  const abort = new Promise((resolve) => disconnected.signal.addEventListener("abort", resolve, { once: true }));
  await disconnected.reader.cancel();
  await abort;
  const pending = await Promise.all([part(), part()]);
  const stopped = await f.post("/api/live/camera/stop", { view }, cookie);
  assert.equal(stopped.status, 200);
  for (const { reader, signal } of pending) {
    await assert.rejects(reader.read());
    assert.equal(signal.aborted, true);
  }
  assert.equal((await f.get(dir + "segment/12.m4s", cookie)).status, 404);
  await start();
  const playing = await part();
  await f.post("/api/session/logout", {}, cookie);
  await assert.rejects(playing.reader.read());
  assert.equal(playing.signal.aborted, true);
  assert.equal((await f.get(dir + "playlist.m3u8", cookie)).status, 401);
  const fresh = await f.login();
  assert.equal(await (await f.get(dir + "master_playlist.m3u8", fresh)).text(), master);
  await f.post("/api/live/camera/stop", { view }, fresh);
});
