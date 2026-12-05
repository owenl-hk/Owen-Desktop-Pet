import { validateToolCall } from "./skyshade/validator.js";
import { resolveColor } from "./skyshade/tools.js";
import { LIGHT_ID } from "./home-assistant.js";

// Unlike the forgiving mock parser, real hardware accepts only a complete,
// positive, single-command grammar. Unmatched text must never be discarded.
const TARGET = String.raw`(?:(?:the|my) )?(?:it|(?:bedroom )?(?:(?:artika )?skyshade(?: (?:light|lamp))?|light|lamp))`;
const match = (text, pattern) =>
  text.match(new RegExp(`^(?:${pattern})$`, "i"));
export function planLiveRequest(body, light) {
  if (
    typeof body?.message !== "string" ||
    !body.message.trim() ||
    body.message.length > 1200
  ) {
    throw Object.assign(
      new Error("A message of 1–1200 characters is required."),
      { status: 400 },
    );
  }
  const text = body.message
    .trim()
    .replace(/[.!]+$/, "")
    .replace(/^please\s+/i, "")
    .replace(/\s+please$/i, "")
    .replace(/\s+/g, " ");
  const base = {
    provider: "demo",
    model: "ukkei-live-fixed-grammar",
    toolResults: [],
  };
  const refuse = () => ({
    ...base,
    ok: false,
    refused: true,
    reply:
      "Send one immediate bedroom lamp command, such as “Turn off the bedroom light”, “Set brightness to 40%” or “Make it warm orange”. Questions, other devices, delays and compound instructions do not change the real lamp.",
  });
  if (/^(?:status|show status|light status)$/i.test(text)) {
    return {
      ...base,
      ok: true,
      refused: false,
      reply: `Your real bedroom SkyShade is ${light.on ? "on" : "off"}, with brightness set to ${light.brightness}%.`,
    };
  }
  let tool,
    args = { device_id: LIGHT_ID },
    found;
  if (
    (found = match(
      text,
      `(?:turn|switch) (?:(on|off)(?: ${TARGET})?|${TARGET} (on|off))`,
    ))
  ) {
    tool = `light_turn_${(found[1] || found[2]).toLowerCase()}`;
  } else if (
    (found = match(
      text,
      `(?:set|change|adjust) (?:(?:the )?brightness(?: (?:of|for) ${TARGET})?|${TARGET} brightness)(?: to)? (\\d{1,3}) ?(?:%|percent)`,
    )) ||
    (found = match(
      text,
      `(?:set|dim|brighten) ${TARGET} to (\\d{1,3}) ?(?:%|percent)`,
    ))
  ) {
    tool = "light_set_brightness";
    args.brightness_pct = Number(found[1]);
  } else if (
    (found = match(
      text,
      `(?:set|change|adjust) (?:(?:the )?(?:warmth|temperature|white temperature|colour temperature|color temperature)(?: (?:of|for) ${TARGET})?|${TARGET}(?: (?:warmth|temperature))?) to (\\d{4}) ?(?:k|kelvin)`,
    ))
  ) {
    tool = "light_set_color_temp";
    args.kelvin = Number(found[1]);
  } else if (
    (found = match(text, `make ${TARGET} (.+)`)) ||
    (found = match(
      text,
      `(?:set|change) (?:${TARGET}(?: (?:colour|color))?|(?:the )?(?:colour|color)(?: (?:of|for) ${TARGET})?) to (.+)`,
    ))
  ) {
    // A full colour name/hex must resolve, not just one word inside extra prose.
    if (!resolveColor(found[1])) return refuse();
    tool = "light_set_color";
    args.color = found[1];
  } else return refuse();
  const proposed = { name: tool, arguments: args };
  const validation = validateToolCall(proposed, [
    { id: LIGHT_ID, type: "lights" },
  ]);
  return {
    ...base,
    ok: validation.ok,
    refused: !validation.ok,
    toolResults: [{ proposed, validation }],
    reply: validation.ok
      ? "Validated one immediate SkyShade command."
      : validation.reason,
  };
}
