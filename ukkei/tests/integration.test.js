import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer, planRequest } from "../server/index.js";
import { validateToolCall } from "../server/skyshade/validator.js";

let server, base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));
const plan = (message) => planRequest({ message });
test("integrated Skyshade planner validates warm orange and brightness", () => {
  const color = plan("Make it warm orange");
  assert.equal(color.ok, true);
  assert.equal(color.toolResults[0].validation.args.hex, "#FF8C3B");
  assert.equal(
    plan("Set brightness to 65%").toolResults[0].validation.args.brightness_pct,
    65,
  );
});
test("schedule and cancellation keep the fixed bedroom light target", () => {
  const p = plan("Dim the bedroom at 10");
  assert.equal(p.ok, true);
  assert.equal(p.toolResults[0].validation.tool, "light_schedule");
  assert.equal(p.toolResults[0].validation.args.time, "22:00");
  assert.equal(p.toolResults[0].validation.args.device_id, "skyshade_bedroom");
  assert.equal(
    plan("Cancel all schedules").toolResults[0].validation.tool,
    "light_cancel_schedule",
  );
});
test("compact and explicit 24-hour times never fall back to immediate actions", () => {
  for (const [message, expected] of [
    ["Turn off at 10pm", "22:00"],
    ["Turn off 10pm", "22:00"],
    ["Turn off at 07:30", "07:30"],
    ["Turn off at 7:30", "07:30"],
    ["Turn off at 07", "07:00"],
  ]) {
    const p = plan(message);
    assert.equal(p.ok, true, message);
    assert.equal(p.toolResults[0].validation.tool, "light_schedule", message);
    assert.equal(p.toolResults[0].validation.args.time, expected, message);
  }
});
test("a short timed cancellation cannot create a new dimming schedule", () => {
  const p = plan("Cancel 22:00");
  assert.equal(p.ok, true);
  assert.equal(p.toolResults.length, 1);
  assert.equal(p.toolResults[0].validation.tool, "light_cancel_schedule");
  assert.equal(p.toolResults[0].validation.args.time, "22:00");
  assert.equal(p.toolResults[0].validation.args.all, false);
  assert.equal(plan("Cancel 25:00").ok, false);
});
test("tomorrow intent survives planning and strict server validation", () => {
  const p = plan("Turn off tomorrow 22:00");
  assert.equal(p.ok, true);
  const args = p.toolResults[0].validation.args;
  assert.equal(args.day, "tomorrow");
  assert.equal(args.time, "22:00");
  assert.equal(
    validateToolCall(
      { name: "light_schedule", arguments: { ...args, day: "next week" } },
      [{ id: "skyshade_bedroom", type: "lights" }],
    ).code,
    "INVALID_DAY",
  );
});
test("scheduled dim levels never come from the clock hour", () => {
  for (const message of ["Dim 7:30", "Dim 10pm", "Lower 7:30"]) {
    const p = plan(message);
    assert.equal(p.ok, true, message);
    assert.equal(p.toolResults[0].validation.tool, "light_schedule");
    assert.equal(p.toolResults[0].validation.args.brightness_pct, 25, message);
  }
  assert.equal(
    plan("Dim to 35% at 7:30").toolResults[0].validation.args.brightness_pct,
    35,
  );
});
test("timed and dated cancellation preserve every stated constraint", () => {
  const timed = plan("Cancel all 22:00 timers").toolResults[0].validation;
  assert.equal(timed.tool, "light_cancel_schedule");
  assert.equal(timed.args.all, false);
  assert.equal(timed.args.time, "22:00");
  assert.equal(plan("Cancel all schedules at 25:00").ok, false);
  const dated = plan("Cancel tomorrow at 22:00").toolResults[0].validation;
  assert.equal(dated.args.day, "tomorrow");
  assert.equal(dated.args.time, "22:00");
  assert.equal(
    plan("Cancel all schedules tomorrow").toolResults[0].validation.args.day,
    "tomorrow",
  );
});
test("a multi-day cancellation cannot silently apply only one of its days", () => {
  const p = plan("Cancel all schedules today and tomorrow");
  assert.equal(p.ok, false);
  assert.equal(p.toolResults.length, 0);
  assert.match(p.reply, /one cancellation day at a time/);
});
test("a schedule count is not a cancellation clock qualifier", () => {
  const p = plan("Cancel all 3 schedules");
  assert.equal(p.ok, true);
  assert.equal(p.toolResults[0].validation.tool, "light_cancel_schedule");
  assert.equal(p.toolResults[0].validation.args.all, true);
  assert.equal(plan("Cancel all 3 schedules at 25:00").ok, false);
  assert.equal(
    plan("Cancel all 22:00 timers").toolResults[0].validation.args.all,
    false,
  );
});
test("count-like nouns cannot erase explicit or unknown timing qualifiers", () => {
  const p = plan("Cancel all my at 10 schedules");
  assert.equal(p.ok, true);
  assert.equal(p.toolResults[0].validation.args.all, false);
  assert.equal(p.toolResults[0].validation.args.time, "22:00");
  for (const message of [
    "Cancel all my at 25 schedules",
    "Cancel all my around 10 schedules",
  ]) {
    assert.equal(plan(message).ok, false, message);
  }
  for (const message of [
    "Cancel all 3 schedules",
    "Cancel all my schedules",
    "Clear schedules",
    "Cancel all schedules tomorrow",
  ]) {
    assert.equal(
      plan(message).toolResults[0].validation.args.all,
      true,
      message,
    );
  }
});
test("a bounded count without all never becomes unbounded bulk deletion", () => {
  for (const message of [
    "Clear 2 schedules",
    "Remove 2 timers",
    "Delete 3 schedules",
  ]) {
    assert.equal(plan(message).ok, false, message);
  }
  assert.equal(
    plan("Clear schedules").toolResults[0].validation.args.all,
    true,
  );
  assert.equal(
    plan("Cancel all 3 schedules").toolResults[0].validation.args.all,
    true,
  );
});
test("invalid schedule or cancellation times fail without immediate actions or clearing", () => {
  for (const message of [
    "Turn off at 25:00",
    "Turn off at 07:99",
    "Turn off at 14pm",
    "Cancel the schedule at 25:00",
    "Cancel the schedule",
  ]) {
    const p = plan(message);
    assert.equal(p.ok, false, message);
    assert.ok(
      p.toolResults.every((t) => !t.validation.ok),
      message,
    );
  }
});
test("a percentage after at is still an immediate brightness", () => {
  const p = plan("Set brightness at 10%");
  assert.equal(p.ok, true);
  assert.equal(p.toolResults[0].validation.tool, "light_set_brightness");
  assert.equal(p.toolResults[0].validation.args.brightness_pct, 10);
});
test("off-list requests never validate or run", () => {
  for (const input of [
    "Unlock the front door",
    "Turn on the heater",
    "Show the camera",
  ]) {
    const result = plan(input);
    assert.equal(result.ok, false);
    assert.equal(result.refused, true);
    assert.ok(result.toolResults.every((t) => !t.validation.ok));
  }
});
test("another room or multiple lights never silently targets the bedroom", () => {
  for (const message of [
    "Turn off the living room light",
    "Dim the kitchen light",
    "Make the office light blue",
    "Turn off all lights",
    "Turn off the study light",
  ]) {
    const p = plan(message);
    assert.equal(p.ok, false, message);
    assert.equal(p.toolResults[0].validation.code, "TOOL_NOT_ALLOWED", message);
  }
});
test("study mode remains a bedroom focus preset rather than an office target", () => {
  const p = plan("Study mode");
  assert.equal(p.ok, true);
  assert.deepEqual(
    p.toolResults.map((t) => t.validation.tool),
    ["light_set_brightness", "light_set_color_temp"],
  );
  assert.equal(p.toolResults[0].validation.args.brightness_pct, 100);
  assert.equal(p.toolResults[1].validation.args.kelvin, 5500);
});
test("turning a preset off never activates it at full brightness", () => {
  for (const message of [
    "Turn off study mode",
    "Switch off movie night",
    "Turn off reading mode",
  ]) {
    const p = plan(message);
    assert.equal(p.ok, true, message);
    assert.deepEqual(
      p.toolResults.map((t) => t.validation.tool),
      ["light_turn_off"],
      message,
    );
  }
  assert.equal(
    plan("Study mode").toolResults[0].validation.args.brightness_pct,
    100,
  );
});
test("negated or disabled actions are refused rather than guessed", () => {
  for (const message of [
    "Movie night, but don’t turn off the light",
    "Don't turn off the light",
    "Do not turn on study mode",
    "Disable study mode",
  ]) {
    const p = plan(message);
    assert.equal(p.ok, false, message);
    assert.equal(p.toolResults.length, 0, message);
    assert.match(p.reply, /Nothing changed/);
  }
});
test("invalid ranges fail atomically instead of applying half a request", () => {
  const result = plan("Set brightness to 150% and make it orange");
  assert.equal(result.ok, false);
  assert.ok(
    result.toolResults.some((t) => t.validation.code === "INVALID_BRIGHTNESS"),
  );
});
test("client cannot redirect the server planner to another device or LLM", () => {
  const p = planRequest({
    message: "Turn on the light",
    provider: "claude",
    backendMode: "home_assistant",
    light: { id: "front_door", type: "locks" },
  });
  assert.equal(p.provider, "demo");
  assert.equal(p.toolResults[0].validation.args.device_id, "skyshade_bedroom");
});
test("relative times are computed in the supplied browser timezone", () => {
  const p = planRequest({
    message: "Turn off in 30 minutes",
    timezone: "Asia/Hong_Kong",
  });
  const expected = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(Date.now() + 30 * 60000));
  assert.equal(p.toolResults[0].validation.args.time, expected);
});
test("HTTP serves the app, validates commands and disables all live routes", async () => {
  assert.equal((await fetch(base)).status, 200);
  assert.equal(
    (await fetch(base + "/api/health").then((r) => r.json())).liveEnabled,
    false,
  );
  const response = await fetch(base + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Set brightness to 65%" }),
  });
  assert.equal((await response.json()).ok, true);
  assert.equal(
    (await fetch(base + "/api/config", { method: "POST" })).status,
    403,
  );
  assert.equal(
    (await fetch(base + "/api/ha/test", { method: "POST" })).status,
    403,
  );
});
test("malformed and oversized input is rejected without crashing", async () => {
  for (const [body, status] of [
    ["{", 400],
    [JSON.stringify({ message: "x".repeat(1201) }), 400],
    ["x".repeat(33000), 413],
  ]) {
    assert.equal(
      (
        await fetch(base + "/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        })
      ).status,
      status,
    );
  }
  assert.equal((await fetch(base + "/api/health")).status, 200);
});
test("camera documents independently block networked feeds and device connections", async () => {
  const response = await fetch(base + "/cameras/index.html");
  const csp = response.headers.get("content-security-policy");
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /media-src 'none'/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.match(csp, /form-action 'none'/);
  assert.equal(
    (await fetch(base + "/api/cameras", { method: "POST" })).status,
    403,
  );
  assert.equal(
    (await fetch(base + "/api/mode", { method: "POST" })).status,
    403,
  );
});
test("the live backend fails closed at startup", () => {
  const original = process.env.DEVICE_BACKEND;
  try {
    process.env.DEVICE_BACKEND = "home_assistant";
    assert.throws(() => createServer(), /requires a valid/);
  } finally {
    if (original === undefined) delete process.env.DEVICE_BACKEND;
    else process.env.DEVICE_BACKEND = original;
  }
});
