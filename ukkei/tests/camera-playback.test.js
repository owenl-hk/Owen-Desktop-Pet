import { test } from "node:test";
import assert from "node:assert/strict";
import { playCameraHls } from "../public/camera-playback.js";

class Video extends EventTarget {
  readyState = 0;
  currentTime = 0;
  paused = false;
  canPlayType() { return "maybe"; }
  removeAttribute(name) { delete this[name]; }
  load() {}
}

test("MSE wins over native HLS and fatal media errors get one recovery and one reload", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const calls = [];
  let report;
  class Hls {
    static isMSESupported = () => true;
    static DefaultConfig = { loader: class {} };
    static Events = { ERROR: "hlsError" };
    static ErrorTypes = { MEDIA_ERROR: "mediaError" };
    static ErrorDetails = { BUFFER_APPEND_ERROR: "bufferAppendError" };
    on(_event, callback) { report = (data) => callback("hlsError", data); }
    attachMedia(video) { calls.push(["attach", video]); }
    loadSource(source) { calls.push(["load", source]); }
    recoverMediaError() { calls.push(["recover"]); }
    startLoad() { calls.push(["resume"]); }
    destroy() { calls.push(["destroy"]); }
  }
  const video = new Video();
  const source = "/owner-stream";
  const fallback = t.mock.fn();
  const stop = playCameraHls({
    video, source, hasMse: true, loadHls: async () => ({ default: Hls }),
    onPlaying: t.mock.fn(), onFailure: fallback,
  });
  t.after(stop);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(video.src, undefined);
  assert.deepEqual(calls, [["attach", video], ["load", source]]);
  const error = { type: "mediaError", details: "bufferAppendError", url: "/private-token" };
  video.dispatchEvent(new Event("error"));
  report({ ...error, fatal: false });
  assert.equal(fallback.mock.callCount(), 0);
  assert.equal(warn.mock.callCount(), 0);
  report({ ...error, fatal: true });
  report({ ...error, fatal: true });
  assert.deepEqual(calls.slice(2), [["recover"], ["resume"], ["load", source]]);
  assert.equal(fallback.mock.callCount(), 0);
  report({ ...error, fatal: true });
  report({ ...error, fatal: true });
  assert.deepEqual(calls.at(-1), ["destroy"]);
  assert.equal(fallback.mock.callCount(), 1);
  assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args), [
    ["[Ukkei camera] HLS failed", { type: "mediaError", details: "bufferAppendError", fatal: true }],
  ]);
});

test("native HLS without MSE waits for a decoded frame and only falls back on a real stall", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const warn = t.mock.method(console, "warn", () => {});
  const video = new Video();
  const fallback = t.mock.fn();
  const loadHls = t.mock.fn();
  const onPlaying = t.mock.fn();
  const stop = playCameraHls({
    video, source: "/owner-stream", hasMse: false, loadHls,
    onPlaying, onFailure: fallback,
  });
  t.after(stop);
  await Promise.resolve();
  assert.equal(video.src, "/owner-stream");
  assert.equal(loadHls.mock.callCount(), 0);
  video.dispatchEvent(new Event("error"));
  video.dispatchEvent(new Event("playing"));
  t.mock.timers.tick(16000);
  assert.equal(fallback.mock.callCount(), 0);
  assert.equal(onPlaying.mock.callCount(), 0);
  video.readyState = 2;
  video.dispatchEvent(new Event("playing"));
  assert.equal(onPlaying.mock.callCount(), 1);
  t.mock.timers.tick(15000);
  video.currentTime = 10;
  video.dispatchEvent(new Event("timeupdate"));
  t.mock.timers.tick(19999);
  assert.equal(fallback.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(fallback.mock.callCount(), 1);
  assert.deepEqual(warn.mock.calls[0].arguments[1], {
    type: "timeout", details: "playbackStall", fatal: true,
  });
  assert.equal(video.src, undefined);
});

test("startup timeout does not wait forever for a first frame", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const warn = t.mock.method(console, "warn", () => {});
  const video = new Video();
  const fallback = t.mock.fn();
  const stop = playCameraHls({
    video, source: "/owner-stream", hasMse: false,
    onPlaying: t.mock.fn(), onFailure: fallback,
  });
  t.after(stop);
  await Promise.resolve();
  t.mock.timers.tick(29999);
  assert.equal(fallback.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(fallback.mock.callCount(), 1);
  assert.deepEqual(warn.mock.calls[0].arguments[1], {
    type: "timeout", details: "startupTimeout", fatal: true,
  });
});
