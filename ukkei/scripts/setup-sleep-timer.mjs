// Owner-approved installation only. Never starts a timer or changes the lamp.
// API references: HA core components/timer/__init__.py and components/config/automation.py.
import { HA_ENTITY, HA_TIMER } from "../server/home-assistant.js";

const origin = new URL(process.env.HA_BASE_URL).origin;
const token = process.env.HA_TOKEN;
if (!token) throw new Error("HA_TOKEN is required.");
const configPath =
  "/api/config/automation/config/ukkei_skyshade_sleep_timer_auto_off";
const automation = {
  alias: "Ukkei SkyShade auto-off",
  description:
    "Turns off only the bedroom SkyShade when its dedicated Ukkei timer finishes.",
  triggers: [
    {
      trigger: "event",
      event_type: "timer.finished",
      event_data: { entity_id: HA_TIMER },
    },
  ],
  conditions: [],
  actions: [{ action: "light.turn_off", target: { entity_id: HA_ENTITY } }],
  mode: "single",
};
async function request(path, body) {
  const response = await fetch(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (response.status === 404 && !body) return null;
  if (!response.ok)
    throw new Error(`Setup request rejected (${response.status}).`);
  return response.json();
}
async function createTimer() {
  return new Promise((resolve, reject) => {
    const url = new URL("/api/websocket", origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    const timeout = setTimeout(
      () => done(new Error("Timer creation could not be confirmed.")),
      15000,
    );
    let settled = false;
    function done(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.close();
      error ? reject(error) : resolve();
    }
    socket.addEventListener("error", () =>
      done(new Error("Timer setup connection failed.")),
    );
    socket.addEventListener("close", () => {
      if (!settled) done(new Error("Timer setup disconnected."));
    });
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === "auth_required")
        socket.send(JSON.stringify({ type: "auth", access_token: token }));
      if (message.type === "auth_invalid")
        done(new Error("Timer setup is not authorized."));
      if (message.type === "auth_ok")
        socket.send(
          JSON.stringify({
            id: 1,
            type: "timer/create",
            name: "Ukkei SkyShade sleep timer",
            duration: "00:30:00",
            restore: true,
            icon: "mdi:weather-night",
          }),
        );
      if (message.type === "result" && message.id === 1)
        done(
          message.success
            ? null
            : new Error("Home Assistant rejected timer creation."),
        );
    });
  });
}

const lamp = await request(`/api/states/${HA_ENTITY}`);
if (lamp?.entity_id !== HA_ENTITY)
  throw new Error("Approved SkyShade was not found.");
const existingTimer = await request(`/api/states/${HA_TIMER}`);
const existingAutomation = await request(configPath);
if (existingTimer || existingAutomation)
  throw new Error(
    "The fixed timer or automation already exists; inspect it instead of overwriting it.",
  );
await createTimer();
const created = await request(`/api/states/${HA_TIMER}`);
if (created?.entity_id !== HA_TIMER || created.state !== "idle")
  throw new Error(
    "Expected idle SkyShade timer was not confirmed. No automation was written.",
  );
await request(configPath, automation);
const saved = await request(configPath);
if (
  JSON.stringify(saved?.actions) !== JSON.stringify(automation.actions) ||
  JSON.stringify(saved?.triggers) !== JSON.stringify(automation.triggers)
)
  throw new Error("Verify the saved auto-off configuration before use.");
console.log(
  "Created the idle SkyShade timer and fixed-lamp auto-off automation. No timer was started and no lamp service was called.",
);
