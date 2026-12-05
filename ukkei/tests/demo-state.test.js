import { test } from "node:test";
import assert from "node:assert/strict";
import {
  settleChatState,
  overdueSchedules,
  scheduleDueAt,
  matchesScheduleCancellation,
} from "../public/demo-state.js";

test("a delayed chat response cannot erase another tab’s home edits or reset", () => {
  const original = { version: 1, home: "My home", devices: [], messages: [] };
  const completed = {
    ...original,
    home: "My home",
    messages: ["old request result"],
  };
  const newer = {
    ...original,
    home: "Owen’s house",
    devices: [{ id: "new device" }],
  };
  const result = settleChatState(
    JSON.stringify(original),
    completed,
    JSON.stringify(newer),
  );
  assert.equal(result.conflict, true);
  assert.deepEqual(result.state, newer);
  assert.deepEqual(result.state.messages, []);
});
test("an uncontested chat keeps its completed transaction", () => {
  const original = { version: 1, devices: [] },
    completed = { ...original, on: false };
  const result = settleChatState(
    JSON.stringify(original),
    completed,
    JSON.stringify(original),
  );
  assert.equal(result.conflict, false);
  assert.equal(result.state, completed);
});
test("catch-up runs missed schedules by due time rather than creation order", () => {
  const schedules = [
    { id: "later-off", dueAt: 200, on: false },
    { id: "earlier-on", dueAt: 100, on: true },
    { id: "future", dueAt: 400, on: true },
  ];
  const due = overdueSchedules(schedules, 300);
  assert.deepEqual(
    due.map((s) => s.id),
    ["earlier-on", "later-off"],
  );
  let on = true;
  for (const s of due) on = s.on;
  assert.equal(on, false);
  assert.equal(schedules[0].id, "later-off");
});
test("tomorrow chooses the next calendar day even when the time is still ahead today", () => {
  for (const hour of [6, 23]) {
    const now = new Date(2026, 10, 29, hour, 15);
    const due = new Date(scheduleDueAt("22:00", "tomorrow", now));
    assert.equal(due.getDate(), 30);
    assert.equal(due.getHours(), 22);
    assert.equal(due.getMinutes(), 0);
  }
  const now = new Date(2026, 10, 29, 6, 15);
  assert.equal(new Date(scheduleDueAt("22:00", undefined, now)).getDate(), 29);
});
test("cancellation by day keeps same-time schedules on other dates and devices", () => {
  const now = new Date(2026, 10, 29, 6, 15);
  const today = {
    device_id: "skyshade_bedroom",
    time: "22:00",
    dueAt: scheduleDueAt("22:00", undefined, now),
  };
  const tomorrow = { ...today, dueAt: scheduleDueAt("22:00", "tomorrow", now) };
  const args = {
    device_id: "skyshade_bedroom",
    time: "22:00",
    day: "tomorrow",
    all: false,
  };
  assert.equal(matchesScheduleCancellation(today, args, now), false);
  assert.equal(matchesScheduleCancellation(tomorrow, args, now), true);
  assert.equal(
    matchesScheduleCancellation({ ...tomorrow, device_id: "other" }, args, now),
    false,
  );
  assert.equal(
    matchesScheduleCancellation({ ...tomorrow, time: "23:00" }, args, now),
    false,
  );
  assert.equal(
    matchesScheduleCancellation(today, { ...args, all: true }, now),
    false,
  );
  assert.equal(
    matchesScheduleCancellation(
      { ...tomorrow, time: "23:00" },
      { ...args, all: true },
      now,
    ),
    true,
  );
  assert.equal(
    matchesScheduleCancellation(today, { ...args, day: "today" }, now),
    true,
  );
});
