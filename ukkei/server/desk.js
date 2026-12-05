// Desk lamp bridge (written at the hackathon, 5 Dec 2026).
// Ukkei's SkyShade code is untouched. This is a separate, fixed list of five lamp buttons
// that the cat server presses on the real desk lamp through the ESP32 IR board.
const CAT_URL = process.env.CAT_URL || "http://localhost:3000";
const ACTIONS = ["power", "bright", "dim", "red", "white"];

const REPLIES = {
  power: "Done. I toggled the desk lamp.",
  bright: "Done. The desk lamp is brighter.",
  dim: "Done. The desk lamp is dimmer.",
  red: "Red focus light is on.",
  white: "White focus light is on.",
};

export function parseDesk(message) {
  const m = String(message).toLowerCase();
  if (/\bred\b|\bfocus\b|\block in\b/.test(m)) return "red";
  if (/\bwhite\b|\bdaylight\b|\bread(ing)?\b/.test(m)) return "white";
  if (/\bdim\b|\bdarker\b|\blower\b|\bsofter\b/.test(m)) return "dim";
  if (/\bbright(er|en)?\b|\blighter\b|\bmore light\b/.test(m)) return "bright";
  if (/\b(turn|switch)\b.*\b(on|off)\b|\bpower\b|\btoggle\b|\blamp\b/.test(m)) return "power";
  return null;
}

export async function deskCommand(body) {
  let action = null;
  if (typeof body?.action === "string") action = ACTIONS.includes(body.action) ? body.action : null;
  else if (typeof body?.message === "string") action = parseDesk(body.message.slice(0, 300));
  if (!action) {
    return {
      ok: false,
      reply: "I can set the desk lamp to red focus or white focus, dim it, brighten it, or turn it on and off.",
    };
  }
  try {
    const res = await fetch(`${CAT_URL}/api/lamp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.sent) return { ok: false, action, reply: "The desk lamp did not answer. Check the ESP32 cable." };
    return { ok: true, action, reply: REPLIES[action] };
  } catch {
    return { ok: false, action, reply: "The cat server is not running, so the lamp cannot be reached." };
  }
}
