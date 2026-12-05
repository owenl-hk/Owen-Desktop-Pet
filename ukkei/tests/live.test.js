import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server/index.js";
import { createHomeAssistant, HA_ENTITY } from "../server/home-assistant.js";

const env = {
  DEVICE_BACKEND: "home_assistant",
  HA_BASE_URL: "http://ha.example.test",
  HA_TOKEN: "fake-test-token-not-a-credential",
  UKKEI_APP_PASSWORD: "fake-owner-password-for-tests",
};
const requests = [];
let lamp, failureMode;
function reset() {
  requests.length = 0;
  failureMode = null;
  lamp = {
    entity_id: HA_ENTITY,
    state: "on",
    attributes: {
      brightness: 102,
      color_temp_kelvin: 4000,
      color_mode: "color_temp",
      rgb_color: [255, 240, 220],
    },
  };
}
async function haFetch(url, options) {
  assert.equal(options.headers.Authorization, `Bearer ${env.HA_TOKEN}`);
  assert.equal(options.redirect, "error");
  const path = new URL(url).pathname;
  if (path === "/api/states") return Response.json([]);
  const body = options.body && JSON.parse(options.body);
  requests.push({ path, method: options.method, body });
  assert.ok(
    [
      `/api/states/${HA_ENTITY}`,
      "/api/services/light/turn_on",
      "/api/services/light/turn_off",
    ].includes(path),
  );
  if (options.method === "POST") {
    assert.equal(body.entity_id, HA_ENTITY);
    if (failureMode === "post") throw new Error(`secret ${env.HA_TOKEN}`);
    lamp.state = path.endsWith("turn_off") ? "off" : "on";
    if (body.brightness_pct)
      lamp.attributes.brightness = (body.brightness_pct * 255) / 100;
    if (body.color_temp_kelvin) {
      lamp.attributes.color_temp_kelvin = body.color_temp_kelvin;
      lamp.attributes.color_mode = "color_temp";
    }
    if (body.rgb_color) {
      lamp.attributes.rgb_color = body.rgb_color;
      lamp.attributes.color_mode = "rgb";
    }
    return Response.json([]);
  }
  if (
    failureMode === "state" ||
    (failureMode === "first-state" && requests.length === 1) ||
    (failureMode === "confirmation" &&
      requests.some((r) => r.method === "POST"))
  )
    throw new Error(`secret ${env.HA_TOKEN}`);
  return Response.json(lamp);
}
let server, base, cookie;
before(async () => {
  reset();
  server = createServer({ env, fetchImpl: haFetch });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + "/api/session/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: env.UKKEI_APP_PASSWORD }),
  });
  cookie = login.headers.get("set-cookie").split(";")[0];
});
after(() => new Promise((resolve) => server.close(resolve)));
const post = (path, body, headers = {}) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, ...headers },
    body: JSON.stringify(body),
  });
const writes = () => requests.filter((r) => r.method === "POST");

async function loadWebApp(t, sessionCookie = "") {
  const calls = [];
  let selectLive, status;
  const nodes = new Map();
  const modal = {
    open: false,
    showModal() { this.open = true; },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, { addEventListener() {} });
      return nodes.get(selector);
    },
  };
  const app = {
    querySelectorAll: () => [],
    querySelector(selector) {
      if (selector === ".topbar")
        return { insertAdjacentHTML: (_, markup) => { status = markup; } };
      if (selector === ".demo-note" || selector === ".footer span") return {};
      return null;
    },
  };
  const globals = {
    document: {
      querySelector: (selector) => ({ "#app": app, "#modal": modal })[selector],
      querySelectorAll: (selector) =>
        selector === "[data-action]"
          ? [{ dataset: { action: "live" }, addEventListener: (_, fn) => { selectLive = fn; } }]
          : [],
    },
    localStorage: { getItem: () => null },
    location: { hash: "" },
    window: { addEventListener() {} },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  t.mock.method(globalThis, "setInterval", () => {});
  const realFetch = fetch;
  t.mock.method(globalThis, "fetch", (path, options) => {
    calls.push(path);
    return realFetch(base + path, {
      ...options,
      headers: { ...options.headers, Cookie: sessionCookie },
    });
  });
  await import(`../public/app.js?${sessionCookie ? "owner" : "anonymous"}`);
  return { app, modal, calls, status: () => status, selectLive: () => selectLive() };
}

test("owner session automatically enters web Live without an unlock dialog", async (t) => {
  reset();
  const ui = await loadWebApp(t, cookie);
  assert.deepEqual(ui.calls, ["/api/health", "/api/live/state"]);
  assert.match(ui.app.innerHTML, /data-action="live" aria-pressed="true"/);
  assert.match(ui.status(), /Live · Bedroom SkyShade/);
  assert.equal(ui.modal.open, false);
});

test("anonymous startup stays in Demo and selecting Live opens the owner unlock", async (t) => {
  reset();
  const ui = await loadWebApp(t);
  assert.match(ui.app.innerHTML, /data-action="demo" aria-pressed="true"/);
  assert.equal(ui.modal.open, false);
  await ui.selectLive();
  assert.equal(ui.modal.open, true);
  assert.match(ui.modal.innerHTML, /Sign in to Live/);
  assert.match(ui.app.innerHTML, /data-action="live" aria-pressed="false"/);
  assert.deepEqual(ui.calls, ["/api/health", "/api/health"]);
  assert.deepEqual(requests, []);
});

test("live setup fails closed and mock ignores even present HA credentials", () => {
  assert.equal(
    createHomeAssistant({ ...env, DEVICE_BACKEND: "mock" }, haFetch),
    null,
  );
  for (const extra of [
    { HA_TOKEN: "" },
    { HA_BASE_URL: "http://user:pass@ha.test" },
    { HA_BASE_URL: "http://ha.test/path" },
    { HA_BASE_URL: "file:///etc/passwd" },
    { DEVICE_BACKEND: "anything" },
  ]) {
    assert.throws(() => createHomeAssistant({ ...env, ...extra }, haFetch));
  }
});
test("live health and state return only sanitized lamp information", async () => {
  reset();
  const health = await (await fetch(base + "/api/health")).json();
  assert.equal(health.liveEnabled, true);
  assert.equal(health.backend, "home_assistant");
  const state = await (
    await fetch(base + "/api/live/state", { headers: { Cookie: cookie } })
  ).json();
  assert.equal(state.light.id, "skyshade_bedroom");
  assert.equal(state.light.brightness, 40);
  assert.ok(!JSON.stringify({ health, state }).includes(env.HA_TOKEN));
  assert.ok(!JSON.stringify(state).includes(env.HA_BASE_URL));
});
test("chat uses actual state, ignores supplied targets and sends only the approved entity", async () => {
  reset();
  const result = await (
    await post("/api/live/chat", {
      message: "Set brightness to 65%",
      entity_id: "light.other",
      light: { brightness_pct: 1 },
      haBaseUrl: "http://evil.test",
    })
  ).json();
  assert.equal(result.executed, true);
  assert.equal(result.light.brightness, 65);
  assert.deepEqual(writes(), [
    {
      path: "/api/services/light/turn_on",
      method: "POST",
      body: { entity_id: HA_ENTITY, brightness_pct: 65 },
    },
  ]);
});
test("validated immediate tools use the HA light service for on/off, warmth and RGB", async () => {
  for (const [tool, args, service, expected] of [
    ["light_turn_off", {}, "turn_off", {}],
    ["light_turn_on", {}, "turn_on", {}],
    [
      "light_set_brightness",
      { brightness_pct: 40 },
      "turn_on",
      { brightness_pct: 40 },
    ],
    [
      "light_set_color_temp",
      { kelvin: 3000 },
      "turn_on",
      { color_temp_kelvin: 3000 },
    ],
    [
      "light_set_color",
      { color: "warm orange" },
      "turn_on",
      { rgb_color: [255, 140, 59] },
    ],
  ]) {
    reset();
    const response = await post("/api/live/control", {
      tool,
      arguments: { device_id: "skyshade_bedroom", ...args },
    });
    assert.equal(response.status, 200, await response.text());
    assert.deepEqual(writes()[0], {
      path: `/api/services/light/${service}`,
      method: "POST",
      body: { entity_id: HA_ENTITY, ...expected },
    });
  }
});
test("off-list targets, injected entity IDs and invalid values never make a service call", async () => {
  for (const body of [
    { tool: "light_turn_on", arguments: { device_id: "skyshade_living" } },
    {
      tool: "light_turn_on",
      arguments: { device_id: "skyshade_bedroom", entity_id: "all" },
    },
    {
      tool: "light_set_brightness",
      arguments: { device_id: "skyshade_bedroom", brightness_pct: 101 },
    },
    {
      tool: "light_schedule",
      arguments: {
        device_id: "skyshade_bedroom",
        time: "22:00",
        action: "off",
      },
    },
    { tool: "lock_open", arguments: { device_id: "skyshade_bedroom" } },
  ]) {
    reset();
    assert.equal((await post("/api/live/control", body)).status, 400);
    assert.equal(writes().length, 0);
  }
});
test("refused, negated, other-room and scheduled chat never changes a real device", async () => {
  for (const message of [
    "Unlock the front door",
    "Turn on the heater",
    "Turn off the living room light",
    "Don't turn on the light",
    "Turn off at 22:00",
    "Cancel all schedules",
    "Set brightness to 150%",
    "Make it warm orange and turn off at 22:00",
    "Turn off after 30 minutes",
    "Turn off the plug",
    "Turn off the iron",
    "Turn off the light and then turn on the light",
    "Should I turn off the light?",
    "Tell me how to turn off the light",
    "Turn off the bedroom light unless I am home",
    "Make it warm orange after 30 minutes",
    "Make it warm orange and set brightness to 40%",
    "Turn off the bedroom light; then turn it on",
    "Turn off the bedroom",
    "Make it constructor",
    "Make it __proto__",
  ]) {
    reset();
    const result = await (await post("/api/live/chat", { message })).json();
    assert.equal(result.refused, true, message);
    assert.equal(writes().length, 0, message);
  }
});
test("the real-lamp grammar accepts complete explicit requests and known colours", async () => {
  for (const message of [
    "Turn on",
    "Turn off the bedroom light",
    "Switch my SkyShade on",
    "Please turn my bedroom Artika SkyShade light on.",
    "Set brightness to 47%",
    "Set the brightness of the bedroom light to 40%",
    "Dim the light to 25%",
    "Set warmth to 3000 K",
    "Set the bedroom light to 6500 kelvin",
    "Make it warm orange",
    "Change the colour to lavender",
    "Set the lamp to #FF8C3B",
  ]) {
    reset();
    const result = await (await post("/api/live/chat", { message })).json();
    assert.equal(result.executed, true, message);
    assert.equal(writes().length, 1, message);
  }
});
test("inherited object properties cannot become manual lamp colours", async () => {
  for (const color of ["constructor", "__proto__"]) {
    reset();
    const response = await post("/api/live/control", {
      tool: "light_set_color",
      arguments: { device_id: "skyshade_bedroom", color },
    });
    assert.equal(response.status, 400);
    assert.equal(writes().length, 0);
  }
});
test("Demo chat still has no real effect even when Live is configured", async () => {
  reset();
  assert.equal(
    (await (await post("/api/chat", { message: "Turn off" })).json()).ok,
    true,
  );
  assert.equal(requests.length, 0);
});
test("cross-origin live requests are rejected before contacting HA", async () => {
  reset();
  assert.equal(
    (
      await post(
        "/api/live/chat",
        { message: "Turn off" },
        { Origin: "https://evil.example" },
      )
    ).status,
    403,
  );
  assert.equal(requests.length, 0);
});
test("connection failures do not leak credentials or pretend an uncertain command did nothing", async () => {
  reset();
  failureMode = "post";
  const response = await post("/api/live/chat", { message: "Turn off" });
  assert.equal(response.status, 503);
  const text = await response.text();
  assert.equal(JSON.parse(text).mayHaveChanged, true);
  assert.equal(JSON.parse(text).phase, "service");
  assert.match(text, /may have reached/);
  assert.ok(!text.includes(env.HA_TOKEN));
  assert.equal(writes().length, 1);
  reset();
  failureMode = "state";
  const failedState = await post("/api/live/chat", { message: "Turn off" });
  assert.equal(failedState.status, 503);
  assert.equal(writes().length, 0);
});
test("a transient lamp read retries once without ever replaying a light service", async () => {
  reset();
  failureMode = "first-state";
  const response = await fetch(base + "/api/live/state", {
    headers: { Cookie: cookie },
  });
  assert.equal(response.status, 200);
  assert.equal(requests.length, 2);
  assert.equal(writes().length, 0);
});
test("accepted service with failed readback is distinguished and never automatically repeated", async () => {
  reset();
  failureMode = "confirmation";
  const response = await post("/api/live/chat", { message: "Turn off" });
  const data = await response.json();
  assert.equal(response.status, 503);
  assert.equal(data.phase, "confirmation");
  assert.equal(data.mayHaveChanged, true);
  assert.match(data.error, /accepted the command/);
  assert.equal(writes().length, 1);
  assert.equal(lamp.state, "off");
  assert.ok(!JSON.stringify(data).includes(env.HA_TOKEN));
});
test("a valid tailnet state read slower than the old 2.5s cutoff can complete", async () => {
  reset();
  const ha = createHomeAssistant(env, async (url, options) => {
    const { setTimeout } = await import("node:timers/promises");
    await setTimeout(3400, undefined, { signal: options.signal });
    return haFetch(url, options);
  });
  const actual = await ha.state();
  assert.equal(actual.id, "skyshade_bedroom");
  assert.equal(requests.length, 1);
  assert.equal(writes().length, 0);
});
test("a valid HA action taking longer than the old eight-second cutoff can complete", async () => {
  reset();
  const ha = createHomeAssistant(env, async (url, options) => {
    if (options.method === "POST") {
      const { setTimeout } = await import("node:timers/promises");
      await setTimeout(8300, undefined, { signal: options.signal });
    }
    return haFetch(url, options);
  });
  const actual = await ha.execute([
    {
      ok: true,
      tool: "light_turn_off",
      args: { device_id: "skyshade_bedroom" },
    },
  ]);
  assert.equal(actual.on, false);
  assert.equal(writes().length, 1);
});
