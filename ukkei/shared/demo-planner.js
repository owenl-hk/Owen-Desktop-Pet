import { runDemoParser } from "../server/skyshade/llm/index.js";
import { validateToolCall } from "../server/skyshade/validator.js";

const BASE_LIGHT = {
  id: "skyshade_bedroom",
  type: "lights",
  name: "Skyshade light",
  room: "Bedroom",
  on: true,
  brightness_pct: 75,
  kelvin: 4000,
  mode: "white",
  color_hex: "#FFF4E4",
  color_label: "Neutral white",
};

export function planRequest(body) {
  if (
    !body ||
    typeof body.message !== "string" ||
    !body.message.trim() ||
    body.message.length > 1200
  ) {
    throw Object.assign(
      new Error("A message of 1–1200 characters is required."),
      { status: 400 },
    );
  }
  const input = body.light || {};
  const light = { ...BASE_LIGHT };
  if (typeof input.on === "boolean") light.on = input.on;
  if (
    Number.isInteger(input.brightness_pct) &&
    input.brightness_pct >= 1 &&
    input.brightness_pct <= 100
  )
    light.brightness_pct = input.brightness_pct;
  if (
    Number.isInteger(input.kelvin) &&
    input.kelvin >= 2700 &&
    input.kelvin <= 6500
  )
    light.kelvin = input.kelvin;
  if (["white", "color"].includes(input.mode)) light.mode = input.mode;
  if (
    typeof input.color_hex === "string" &&
    /^#[a-f\d]{6}$/i.test(input.color_hex)
  )
    light.color_hex = light.color_label = input.color_hex;
  // Times typed as HH:MM are interpreted in the browser. Rewrite relative times
  // using its IANA zone rather than silently interpreting them in the server zone.
  let message = body.message;
  const relative = /\bin\s+(\d{1,3})\s*(min(?:ute)?s?|hr?s?|hours?)\b/gi;
  let timezone = "Europe/London";
  if (typeof body.timezone === "string") {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: body.timezone }).format();
      timezone = body.timezone;
    } catch {}
  }
  message = message.replace(relative, (_, quantity, unit) => {
    const minutes = Number(quantity) * (/^(h|hr)/i.test(unit) ? 60 : 1);
    const clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(Date.now() + minutes * 60000));
    return `at ${clock}`;
  });
  const schedules = Array.isArray(body.schedules)
    ? body.schedules
        .slice(0, 100)
        .filter(
          (s) =>
            s &&
            s.device_id === BASE_LIGHT.id &&
            typeof s.time === "string" &&
            typeof s.action === "string",
        )
        .map((s) => ({
          device_id: s.device_id,
          time: s.time.slice(0, 5),
          action: s.action.slice(0, 12),
          brightness_pct: s.brightness_pct,
        }))
    : [];
  const plan = runDemoParser({ message, devices: [light], schedules });
  const toolResults = plan.toolCalls.map((proposed) => ({
    proposed,
    validation: validateToolCall(proposed, [light]),
  }));
  const ok = !plan.refused && toolResults.every((t) => t.validation.ok);
  return {
    ok,
    provider: "demo",
    model: "ukkei-local-parser",
    reply: plan.reply,
    refused: !ok,
    toolResults,
  };
}
