import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserLive, CONNECTION_KEY } from "../shared/browser-live.js";
import { HA_ENTITY } from "../server/home-assistant.js";

function fixture({ beforeRead, reportedState } = {}) {
  const data = new Map(),
    requests = [];
  const storage = {
    getItem: (k) => data.get(k) || null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  let on = true;
  const bridge = createBrowserLive({
    storage,
    fetchImpl: async (url, options) => {
      requests.push({ url, ...options });
      assert.equal(
        options.headers.Authorization,
        "Bearer fake-browser-fixture-token",
      );
      if (options.method === "POST") {
        const body = JSON.parse(options.body);
        assert.equal(body.entity_id, HA_ENTITY);
        assert.ok(
          [
            "https://ha.example.test/api/services/light/turn_on",
            "https://ha.example.test/api/services/light/turn_off",
          ].includes(url),
        );
        on = !url.endsWith("turn_off");
        return new Response("[]");
      }
      await beforeRead?.();
      assert.equal(url, `https://ha.example.test/api/states/${HA_ENTITY}`);
      return new Response(
        JSON.stringify({
          entity_id: HA_ENTITY,
          state: reportedState ?? (on ? "on" : "off"),
          attributes: {
            brightness: 102,
            color_temp_kelvin: 4000,
            color_mode: "color_temp",
          },
        }),
      );
    },
  });
  return { bridge, storage, data, requests };
}
test("static Demo/health never contacts HA until an owner configures this browser", async () => {
  const { bridge, requests } = fixture();
  assert.equal((await bridge.request("/api/health")).liveEnabled, false);
  await assert.rejects(bridge.request("/api/live/state"), { status: 401 });
  await assert.rejects(bridge.request("/api/live/camera"), /disabled/);
  assert.equal(requests.length, 0);
});
test("the static Live bridge cannot request camera media even with saved HA credentials", async () => {
  const { bridge, requests } = fixture();
  await bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  bridge.connect();
  await assert.rejects(bridge.request("/api/live/camera"), /disabled/);
  assert.equal(requests.length, 1);
});
test("saved connection tests only the approved entity; public settings never return the token", async () => {
  const { bridge, data, requests } = fixture();
  await bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  assert.deepEqual(bridge.settings(), {
    configured: true,
    origin: "https://ha.example.test",
  });
  assert.equal(requests.length, 1);
  assert.ok(data.get(CONNECTION_KEY).includes("fake-browser-fixture-token"));
  assert.ok(
    !JSON.stringify(bridge.settings()).includes("fake-browser-fixture-token"),
  );
});
test("direct Live keeps the fixed-target validator and refuses schedules and other devices", async () => {
  const { bridge, requests } = fixture();
  await bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  bridge.connect();
  await assert.rejects(
    bridge.request("/api/live/control", {
      tool: "light_turn_off",
      arguments: { device_id: "kitchen" },
    }),
  );
  await assert.rejects(
    bridge.request("/api/live/control", {
      tool: "light_schedule",
      arguments: { device_id: "skyshade_bedroom", time: "07:00", action: "on" },
    }),
  );
  assert.equal(
    (
      await bridge.request("/api/live/chat", {
        message: "Turn off the kitchen light",
      })
    ).executed,
    false,
  );
  const result = await bridge.request("/api/live/chat", {
    message: "Turn off the bedroom light",
    entity_id: "light.kitchen",
  });
  assert.equal(result.light.on, false);
  assert.equal(requests.filter((r) => r.method === "POST").length, 1);
});
test("reachable HA with an unavailable lamp is distinguished without saving credentials or sending controls", async () => {
  for (const reportedState of ["unavailable", "unknown"]) {
    const { bridge, data, requests } = fixture({ reportedState });
    await assert.rejects(
      bridge.testAndSave("https://ha.example.test", "fake-browser-fixture-token"),
      /Home Assistant is reachable, but your bedroom SkyShade is unavailable/,
    );
    assert.equal(bridge.settings().configured, false);
    assert.equal(data.has(CONNECTION_KEY), false);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "GET");
  }
});
test("a changed address cannot receive an old saved token; forgetting also locks another tab", async () => {
  const { bridge, requests, storage } = fixture();
  await bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  await assert.rejects(
    bridge.testAndSave("https://different.example.test", ""),
  );
  assert.equal(requests.length, 1);
  const otherTab = createBrowserLive({
    storage,
    fetchImpl: () => {
      throw new Error("must not fetch");
    },
  });
  otherTab.connect();
  await bridge.request("/api/session/logout");
  await assert.rejects(otherTab.request("/api/live/state"), { status: 401 });
  assert.equal(bridge.settings().configured, false);
});
test("another tab's new HA address cannot silently redirect a connected tab", async () => {
  const { bridge, data, requests } = fixture();
  await bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  bridge.connect();
  await bridge.request("/api/live/state");
  const before = requests.length;
  data.set(
    CONNECTION_KEY,
    JSON.stringify({
      origin: "https://second-ha.example.test",
      token: "different-fixture-token",
    }),
  );
  await assert.rejects(
    bridge.request("/api/live/control", {
      tool: "light_turn_off",
      arguments: { device_id: "skyshade_bedroom" },
    }),
    { status: 401 },
  );
  assert.equal(requests.length, before);
});
test("Forget invalidates a connection test still waiting on HA, including another tab", async () => {
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const { bridge, storage, data } = fixture({ beforeRead: () => waiting });
  const pending = bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  const otherTab = createBrowserLive({ storage });
  await otherTab.forget();
  release();
  await assert.rejects(pending, /connection changed while testing/);
  assert.equal(data.has(CONNECTION_KEY), false);
  assert.equal(bridge.settings().configured, false);
});
test("forgetting during a chat's HA preflight prevents its later service call", async () => {
  let paused = false,
    release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const { bridge, storage, requests } = fixture({
    beforeRead: () => (paused ? waiting : undefined),
  });
  await bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  bridge.connect();
  paused = true;
  const pending = bridge.request("/api/live/chat", {
    message: "Turn off the bedroom light",
  });
  await Promise.resolve();
  await createBrowserLive({ storage }).forget();
  release();
  await assert.rejects(pending, { status: 401 });
  assert.equal(requests.filter((r) => r.method === "POST").length, 0);
});
test("Forget works where secure-context-only randomUUID is unavailable", async (t) => {
  const { bridge, data } = fixture();
  await bridge.testAndSave(
    "https://ha.example.test",
    "fake-browser-fixture-token",
  );
  t.mock.method(crypto, "randomUUID", () => {
    throw new TypeError("Unavailable on HTTP");
  });
  await bridge.forget();
  assert.equal(data.has(CONNECTION_KEY), false);
  assert.equal(bridge.settings().configured, false);
});
