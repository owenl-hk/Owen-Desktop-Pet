import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const COOKIE = "__Host-ukkei_owner";
const TTL = 24 * 60 * 60 * 1000;
const digest = (value) => createHash("sha256").update(value).digest();
export function createOwnerAuth(password) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 512 ||
    !password.trim()
  ) {
    throw new Error(
      "Live mode requires a server-only UKKEI_APP_PASSWORD of 12–512 characters.",
    );
  }
  const expected = digest(password),
    sessions = new Map();
  let failures = 0,
    windowEnd = 0;
  function sessionKey(req) {
    const token = String(req.headers.cookie || "").match(
      /(?:^|;\s*)__Host-ukkei_owner=([A-Za-z0-9_-]{43})(?:;|$)/,
    )?.[1];
    return token ? digest(token).toString("hex") : "";
  }
  function setCookie(res, token, age) {
    res.setHeader(
      "Set-Cookie",
      `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`,
    );
  }
  return {
    sessionKey,
    authorized(req) {
      return (sessions.get(sessionKey(req)) || 0) > Date.now();
    },
    login(req, res, candidate) {
      const now = Date.now();
      if (now >= windowEnd) {
        failures = 0;
        windowEnd = now + 60000;
      }
      if (failures >= 10) {
        res.setHeader(
          "Retry-After",
          String(Math.ceil((windowEnd - now) / 1000)),
        );
        throw Object.assign(
          new Error("Too many sign-in attempts. Try again in a minute."),
          { status: 429 },
        );
      }
      if (
        typeof candidate !== "string" ||
        candidate.length > 512 ||
        !timingSafeEqual(digest(candidate), expected)
      ) {
        failures++;
        throw Object.assign(new Error("Incorrect home password."), {
          status: 401,
        });
      }
      failures = 0;
      for (const [key, expires] of sessions)
        if (expires <= now) sessions.delete(key);
      const token = randomBytes(32).toString("base64url");
      sessions.set(digest(token).toString("hex"), now + TTL);
      setCookie(res, token, TTL / 1000);
      return { ok: true, authenticated: true };
    },
    logout(req, res) {
      sessions.delete(sessionKey(req));
      setCookie(res, "", 0);
      return { ok: true, authenticated: false };
    },
  };
}
