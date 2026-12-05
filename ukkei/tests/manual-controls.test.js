import test from "node:test";
import assert from "node:assert/strict";
import {
  createHomeAssistant,
  HA_ENTITY,
  HA_TIMER,
  HA_AUTOMATION,
} from "../server/home-assistant.js";
import { createBrowserLive } from "../shared/browser-live.js";
import { manualValidations } from "../shared/manual-controls.js";
import { createServer } from "../server/index.js";

function fixture() {
  const requests = [],
    values = new Map();
  const lamp = {
    entity_id: HA_ENTITY,
    state: "on",
    attributes: {
      brightness: 179,
      color_mode: "color_temp",
      color_temp_kelvin: 4000,
    },
  };
  const timer = { entity_id: HA_TIMER, state: "idle", attributes: {} };
  const automation = { entity_id: HA_AUTOMATION, state: "on", attributes: {} };
  const env = {
    DEVICE_BACKEND: "home_assistant",
    HA_BASE_URL: "https://ha.example.test",
    HA_TOKEN: "fixture-token-not-a-credential",
    UKKEI_APP_PASSWORD: "fixture-owner-password",
  };
  const f = {
    requests,
    lamp,
    timer,
    automation,
    env,
    beforeTimerRead: null,
    failWrite: false,
    failConfirmation: false,
  };
  f.fetchImpl = async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body && JSON.parse(options.body);
    requests.push({ path, method: options.method, body });
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, `Bearer ${env.HA_TOKEN}`);
    if (options.method === "POST") {
      if (f.failWrite) throw new Error("Uncertain delivery");
      if (path.startsWith("/api/services/light/")) {
        assert.equal(body.entity_id, HA_ENTITY);
        lamp.state = path.endsWith("turn_off") ? "off" : "on";
        if (body.brightness_pct)
          lamp.attributes.brightness = body.brightness_pct * 2.55;
        if (body.color_temp_kelvin)
          lamp.attributes.color_temp_kelvin = body.color_temp_kelvin;
      } else {
        assert.equal(body.entity_id, HA_TIMER);
        assert.ok(
          ["/api/services/timer/start", "/api/services/timer/cancel"].includes(
            path,
          ),
        );
        if (f.ignoreTimerWrite) return Response.json([]);
        timer.state = path.endsWith("start") ? "active" : "idle";
        timer.attributes =
          timer.state === "active"
            ? {
                finishes_at: new Date(
                  Date.now() + body.duration * 1000,
                ).toISOString(),
              }
            : {};
      }
      return Response.json([]);
    }
    if (path === `/api/states/${HA_ENTITY}`) return Response.json(lamp);
    if (path === `/api/states/${HA_AUTOMATION}`)
      return f.automation
        ? Response.json(f.automation)
        : new Response("{}", { status: 404 });
    assert.equal(path, `/api/states/${HA_TIMER}`);
    await f.beforeTimerRead?.();
    if (f.failConfirmation && requests.some((r) => r.method === "POST"))
      throw new Error("Lost readback");
    return Response.json(timer);
  };
  f.ha = createHomeAssistant(env, f.fetchImpl);
  f.bridge = createBrowserLive({
    fetchImpl: f.fetchImpl,
    storage: {
      getItem: (k) => values.get(k) || null,
      setItem: (k, v) => values.set(k, v),
      removeItem: (k) => values.delete(k),
    },
  });
  return f;
}

test("lamp scenes become one atomic fixed-light service, never HA scene activation", async () => {
  for (const preset of ["movie", "relax", "read", "daylight"]) {
    const f = fixture();
    const result = await f.ha.execute(manualValidations({ preset }));
    const writes = f.requests.filter((r) => r.method === "POST");
    assert.equal(writes.length, 1);
    assert.equal(writes[0].path, "/api/services/light/turn_on");
    assert.equal(writes[0].body.entity_id, HA_ENTITY);
    assert.ok(writes[0].body.brightness_pct);
    assert.ok(writes[0].body.color_temp_kelvin);
    assert.equal(result.on, true);
    if (preset === "movie")
      assert.deepEqual(writes[0].body, {
        entity_id: HA_ENTITY,
        brightness_pct: 20,
        color_temp_kelvin: 2700,
      });
  }
  for (const body of [
    { preset: "constructor" },
    { preset: "__proto__" },
    { preset: "unknown" },
    { preset: "movie", arguments: { device_id: "kitchen" } },
    { preset: "movie", entity_id: "light.kitchen" },
  ]) {
    assert.throws(() => manualValidations(body), { status: 400 });
  }
});
test("browser scenes and native timers stay inside the two approved fixed targets", async () => {
  const f = fixture();
  await f.bridge.testAndSave(f.env.HA_BASE_URL, f.env.HA_TOKEN);
  f.bridge.connect();
  await f.bridge.request("/api/live/control", { preset: "movie" });
  assert.equal(
    (
      await f.bridge.request("/api/live/timer", {
        action: "start",
        minutes: 30,
      })
    ).timer.state,
    "active",
  );
  assert.equal(
    (await f.bridge.request("/api/live/timer")).timer.state,
    "active",
  );
  assert.equal(
    (await f.bridge.request("/api/live/timer", { action: "cancel" })).timer
      .state,
    "idle",
  );
  const writes = f.requests.filter((r) => r.method === "POST");
  assert.deepEqual(
    writes.map((r) => r.body.entity_id),
    [HA_ENTITY, HA_TIMER, HA_TIMER],
  );
  assert.deepEqual(writes[1].body, { entity_id: HA_TIMER, duration: 1800 });
  assert.ok(
    !JSON.stringify(await f.bridge.request("/api/live/timer")).includes(
      f.env.HA_TOKEN,
    ),
  );
});
test("a timer helper without its enabled auto-off automation cannot pretend to schedule a lamp off", async () => {
  for (const missing of [false, true]) {
    const f = fixture();
    if (missing) f.automation = null;
    else f.automation.state = "off";
    await assert.rejects(f.ha.timerControl({ action: "start", minutes: 30 }), {
      status: 503,
    });
    assert.equal((await f.ha.timerState()).autoOffReady, false);
    assert.ok(f.requests.every((r) => r.method === "GET"));
    // A disabled auto-off must not stop the owner cancelling an existing timer.
    f.timer.state = "active";
    assert.equal((await f.ha.timerControl({ action: "cancel" })).state, "idle");
    assert.deepEqual(
      f.requests
        .filter((r) => r.method === "POST")
        .map((r) => r.body.entity_id),
      [HA_TIMER],
    );
  }
});
test("invalid timers cannot finish a timer, redirect its target or send any request", async () => {
  const f = fixture();
  for (const body of [
    null,
    [],
    { action: "finish" },
    { action: "start", minutes: 0 },
    { action: "start", minutes: "30" },
    { action: "start", minutes: 121 },
    { action: "cancel", minutes: 30 },
    { action: "start", minutes: 30, entity_id: "timer.other" },
  ]) {
    await assert.rejects(f.ha.timerControl(body), { status: 400 });
  }
  assert.equal(f.requests.length, 0);
  assert.equal((await f.ha.timerControl({ action: "cancel" })).state, "idle");
  assert.ok(f.requests.every((r) => r.method === "GET"));
});
test("uncertain, ignored timer writes and failed readback are never replayed", async () => {
  for (const kind of ["failWrite", "failConfirmation", "ignoreTimerWrite"]) {
    const f = fixture();
    f[kind] = true;
    await assert.rejects(f.ha.timerControl({ action: "start", minutes: 15 }), {
      mayHaveChanged: true,
    });
    assert.equal(f.requests.filter((r) => r.method === "POST").length, 1);
  }
});
test("forgetting while the timer preflight waits prevents the delayed write", async () => {
  const f = fixture();
  await f.bridge.testAndSave(f.env.HA_BASE_URL, f.env.HA_TOKEN);
  f.bridge.connect();
  let release, entered;
  const waiting = new Promise((resolve) => {
    entered = resolve;
  });
  f.beforeTimerRead = () => {
    entered();
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const pending = f.bridge.request("/api/live/timer", {
    action: "start",
    minutes: 30,
  });
  await waiting;
  await f.bridge.forget();
  release();
  await assert.rejects(pending, { status: 401 });
  assert.ok(f.requests.every((r) => r.method === "GET"));
});
test("protected server requires owner auth for timers and uses the same atomic scenes", async () => {
  const f = fixture(),
    server = createServer({ env: f.env, fetchImpl: f.fetchImpl });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const method of ["GET", "POST"]) {
      const result = await fetch(base + "/api/live/timer", {
        method,
        ...(method === "POST"
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "start", minutes: 30 }),
            }
          : {}),
      });
      assert.equal(result.status, 401);
    }
    assert.equal(f.requests.length, 0);
    const login = await fetch(base + "/api/session/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: f.env.UKKEI_APP_PASSWORD }),
    });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    for (const [path, body] of [
      ["/api/live/control", { preset: "movie" }],
      ["/api/live/timer", { action: "start", minutes: 60 }],
      ["/api/live/timer", { action: "cancel" }],
    ]) {
      const response = await fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
    }
    assert.deepEqual(
      f.requests
        .filter((r) => r.method === "POST")
        .map((r) => r.body.entity_id),
      [HA_ENTITY, HA_TIMER, HA_TIMER],
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
