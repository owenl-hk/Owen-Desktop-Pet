// Desk lamp bridge (written at the hackathon, 5 Dec 2026).
// Ukkei's SkyShade code is untouched. This is a separate, fixed list of five lamp buttons
// that the cat server presses on the real desk lamp through the ESP32 IR board.
const CAT_URL = process.env.CAT_URL || "http://localhost:3000";
// When Ukkei runs on another computer (the Windows PC), the cat server wants this secret. Set CAT_TOKEN in live.env, never in code.
const CAT_HEADERS = process.env.CAT_TOKEN ? { "X-Cat-Token": process.env.CAT_TOKEN } : {};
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

// Focus sessions live on the cat server; Ukkei starts and stops them and reads the score.
export async function focusStatus() {
  try {
    const res = await fetch(`${CAT_URL}/api/focus`, { headers: CAT_HEADERS, signal: AbortSignal.timeout(4000) });
    return { online: true, ...(await res.json()) };
  } catch {
    return { online: false };
  }
}
async function focusCommand(action) {
  try {
    const res = await fetch(`${CAT_URL}/api/focus`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...CAT_HEADERS },
      body: JSON.stringify({ action }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error("refused");
    if (action === "start") await fetch(`${CAT_URL}/api/lamp`, { method: "POST", headers: { "Content-Type": "application/json", ...CAT_HEADERS }, body: JSON.stringify({ action: "white" }), signal: AbortSignal.timeout(15000) }).catch(() => {});
    return { ok: true, action, reply: action === "start" ? "Focus session started. The cat is watching, and the lamp goes red if you drift." : "Focus session ended. Well done." };
  } catch {
    return { ok: false, action, reply: "The cat server is not running, so I cannot start a focus session." };
  }
}
export function parseFocus(message) {
  const m = String(message).toLowerCase();
  if (/\b(stop|end|finish|done with)\b.*\b(focus|session|studying|study)\b|\bi(?:'?m| am) done\b/.test(m)) return "stop";
  if (/\b(start|begin)\b.*\b(focus|session|study)|\bi(?:'?m| am) (studying|revising|working|focusing)\b|\bwatch me\b|\bfocus session\b/.test(m)) return "start";
  return null;
}

// Same words as the cat's own page: telling Ukkei you are distracted makes the lamp red and the cat angry.
const DISTRACTED = /distract|this track|tell me off|tell off|scold|lazy|procrastinat|not (focus|working|studying)|can'?t focus|bored|scroll|tiktok|tik tok|instagram|youtube|netflix|social media|gaming/;
const FOCUSING = /\b(focus|focusing|focused|concentrat\w*|studying|revis\w*|homework|back to work|productive)\b/;
async function catPost(path, body) {
  return fetch(`${CAT_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...CAT_HEADERS }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
}
async function reactCommand(kind) {
  const red = kind === "distracted";
  try {
    await catPost("/api/mood", { mood: red ? "angry" : "happy", revert: red ? 6000 : 4000 });
    if (red) await catPost("/api/focus", { action: "distracted" });
    const res = await catPost("/api/lamp", { action: red ? "red" : "white" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.sent) return { ok: false, reply: "The desk lamp did not answer. Check the ESP32 cable." };
    return { ok: true, action: red ? "red" : "white", reply: red ? "Caught you. The cat is angry and the lamp is red. Back to it." : "Nice. The lamp is white and the cat is happy." };
  } catch {
    return { ok: false, reply: "The cat server is not running, so the lamp cannot be reached." };
  }
}

export async function deskCommand(body) {
  if (body?.focus === "start" || body?.focus === "stop") return focusCommand(body.focus);
  if (typeof body?.message === "string") {
    const f = parseFocus(body.message.slice(0, 300));
    if (f) return focusCommand(f);
    const m = body.message.slice(0, 300).toLowerCase();
    if (DISTRACTED.test(m)) return reactCommand("distracted");
    if (FOCUSING.test(m) && !/\b(red|white|dim|bright)\b/.test(m)) return reactCommand("focused");
  }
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
      headers: { "Content-Type": "application/json", ...CAT_HEADERS },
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
