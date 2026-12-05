// This is the only real device this prototype is approved to control.
export const HA_ENTITY = "light.bedroom_artika_skyshade";
// Approved scheduling helper; its automation can turn off only HA_ENTITY.
export const HA_TIMER = "timer.ukkei_skyshade_sleep_timer";
export const HA_AUTOMATION = "automation.ukkei_skyshade_auto_off";
export const LIGHT_ID = "skyshade_bedroom";
const IMMEDIATE = new Set([
  "light_turn_on",
  "light_turn_off",
  "light_set_brightness",
  "light_set_color_temp",
  "light_set_color",
]);
const failure = (message, status = 503) =>
  Object.assign(new Error(message), { status });
const CAMERA_ENTITY = /^camera\.[a-z0-9_]+$/;

export function createHomeAssistant(
  env = process.env,
  fetchImpl = fetch,
  { discoverCamera = false } = {},
) {
  const backend = env.DEVICE_BACKEND || "mock";
  if (backend === "mock") return null;
  if (backend !== "home_assistant")
    throw new Error("Unsupported DEVICE_BACKEND.");
  let base;
  try {
    base = new URL(env.HA_BASE_URL);
  } catch {}
  if (
    !base ||
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.search ||
    base.hash ||
    !env.HA_TOKEN ||
    /\s/.test(env.HA_TOKEN)
  ) {
    throw new Error(
      "Live mode requires a valid HA_BASE_URL origin and server-only HA_TOKEN.",
    );
  }
  const origin = base.origin;
  const token = env.HA_TOKEN;
  let cameraEntity = env.HA_CAMERA_ENTITY;
  if (cameraEntity && !CAMERA_ENTITY.test(cameraEntity))
    throw new Error("HA_CAMERA_ENTITY must be a Home Assistant camera entity ID.");
  let cameraLookup;
  let cameraRetryAt = 0;
  let queue = Promise.resolve();

  async function resolveCamera() {
    if (cameraEntity || !discoverCamera) return cameraEntity;
    if (!cameraLookup && Date.now() >= cameraRetryAt) {
      cameraLookup = request("/api/states", undefined, "camera_discovery")
        .then((states) => {
          if (!Array.isArray(states)) return;
          const cameras = states.filter((state) =>
            typeof state?.entity_id === "string" && CAMERA_ENTITY.test(state.entity_id),
          );
          const model = cameras.find((state) =>
            typeof state.attributes?.friendly_name === "string" &&
            /CAM720/i.test(state.attributes.friendly_name),
          );
          cameraEntity = (model || (cameras.length === 1 ? cameras[0] : undefined))?.entity_id;
        })
        .catch(() => {})
        .finally(() => {
          cameraRetryAt = Date.now() + 60000;
          cameraLookup = undefined;
        });
    }
    await cameraLookup;
    return cameraEntity;
  }

  async function camera(snapshot, signal) {
    const entity = await resolveCamera();
    if (!entity) throw failure("The camera feed is not configured.", 403);
    let response, reason;
    try {
      const endpoint = snapshot ? "camera_proxy" : "camera_proxy_stream";
      response = await fetchImpl(`${origin}/api/${endpoint}/${entity}`, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: "error",
        signal,
      });
      const type = response.headers.get("Content-Type")?.trim() || "";
      const allowed = snapshot
        ? /^image\/(?:jpeg|png|webp)$/i.test(type)
        : /^multipart\/x-mixed-replace\s*;\s*boundary=(?:"[\w-]+"|[\w-]+)$/i.test(type);
      if (response.ok && response.body && allowed)
        return { body: response.body, type };
      reason = !response.ok ? "upstream_http" : !response.body ? "empty_body" : "invalid_content_type";
      await response.body?.cancel();
    } catch {
      reason ??= signal.reason?.name === "TimeoutError" ? "upstream_timeout" : "upstream_fetch";
    }
    throw Object.assign(failure("The camera feed is unavailable.", 502), {
      cameraReason: reason, upstreamStatus: response?.status,
    });
  }

  async function request(path, body, phase = "state") {
    // Reads may retry once; a light service call must NEVER be replayed.
    const attempts = body ? 1 : 2;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const started = Date.now();
      let kind = "network",
        retryable = true;
      try {
        const response = await fetchImpl(origin + path, {
          method: body ? "POST" : "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          // HA waits for the action to finish. Its device integration can take
          // longer than our previous 8s cutoff, especially on a cold connection.
          // A tailnet state read can also take longer than the old 2.5s limit.
          signal: AbortSignal.timeout(body ? 20000 : 5000),
          redirect: "error",
        });
        if (!response.ok) {
          kind = "rejected";
          retryable = response.status >= 500;
          throw new Error("rejected");
        }
        kind = "invalid_response";
        return await response.json();
      } catch (error) {
        if (["TimeoutError", "AbortError"].includes(error.name))
          kind = "timeout";
        // Deliberately log only this closed set of metadata: no exception
        // strings, request bodies, headers, addresses or credentials.
        console.warn(
          JSON.stringify({
            event: "ha_request_failed",
            phase,
            kind,
            attempt,
            elapsedMs: Date.now() - started,
          }),
        );
        if (attempt < attempts && retryable) continue;
        // Never return upstream response bodies, addresses, headers or credentials.
        throw Object.assign(
          failure(
            "Home Assistant could not confirm the request. Check the connection and lamp state.",
          ),
          { code: `HA_${kind.toUpperCase()}`, phase },
        );
      }
    }
  }

  async function state(phase = "state") {
    const value = await request(`/api/states/${HA_ENTITY}`, undefined, phase);
    if (value.entity_id !== HA_ENTITY || !["on", "off"].includes(value.state)) {
      const error = failure("Your SkyShade is unavailable in Home Assistant.");
      if (
        value.entity_id === HA_ENTITY &&
        ["unavailable", "unknown"].includes(value.state)
      )
        error.code = "HA_LAMP_UNAVAILABLE";
      throw error;
    }
    const a = value.attributes || {};
    const rgb =
      Array.isArray(a.rgb_color) &&
      a.rgb_color.length === 3 &&
      a.rgb_color.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)
        ? a.rgb_color
            .map((n) => Math.round(n).toString(16).padStart(2, "0"))
            .join("")
        : "fff4e4";
    return {
      id: LIGHT_ID,
      on: value.state === "on",
      brightness: Number.isFinite(a.brightness)
        ? Math.max(1, Math.min(100, Math.round((a.brightness / 255) * 100)))
        : 50,
      kelvin: Number.isFinite(a.color_temp_kelvin) ? a.color_temp_kelvin : 4000,
      mode: ["hs", "rgb", "rgbw", "rgbww", "xy"].includes(a.color_mode)
        ? "color"
        : "white",
      color: `#${rgb}`,
    };
  }

  async function execute(validations) {
    if (
      !validations.length ||
      validations.some(
        (v) =>
          !v.ok || v.args?.device_id !== LIGHT_ID || !IMMEDIATE.has(v.tool),
      )
    ) {
      throw failure(
        "Live mode supports immediate SkyShade on/off, brightness, warmth and colour only. Use Demo for schedules.",
        400,
      );
    }
    if (
      validations.some((v) => v.tool === "light_turn_off") &&
      validations.length !== 1
    ) {
      throw failure(
        "Send the off command separately from other light changes. Nothing was sent.",
        400,
      );
    }
    const data = { entity_id: HA_ENTITY };
    let service = "turn_on";
    for (const { tool, args } of validations) {
      if (tool === "light_turn_off") service = "turn_off";
      if (tool === "light_set_brightness")
        data.brightness_pct = args.brightness_pct;
      if (
        tool === "light_set_color_temp" ||
        (tool === "light_set_color" && args.mode === "white" && args.kelvin)
      ) {
        data.color_temp_kelvin = args.kelvin;
        delete data.rgb_color;
      } else if (tool === "light_set_color") {
        data.rgb_color = args.hex
          .slice(1)
          .match(/../g)
          .map((n) => parseInt(n, 16));
        delete data.color_temp_kelvin;
      }
    }
    try {
      // One validated request becomes one service call, never a partial tool batch.
      await request(`/api/services/light/${service}`, data, "service");
    } catch (error) {
      throw Object.assign(
        failure(
          "A command may have reached your real lamp, but its result could not be confirmed. Check the lamp before retrying.",
        ),
        { mayHaveChanged: true, code: error.code, phase: "service" },
      );
    }
    try {
      return await state("confirmation");
    } catch (error) {
      throw Object.assign(
        failure(
          "Home Assistant accepted the command, but the lamp state could not be read back. Check the lamp before retrying.",
        ),
        { mayHaveChanged: true, code: error.code, phase: "confirmation" },
      );
    }
  }

  async function timerState() {
    const value = await request(`/api/states/${HA_TIMER}`);
    if (
      value?.entity_id !== HA_TIMER ||
      !["active", "paused", "idle"].includes(value.state)
    )
      throw failure("The SkyShade sleep timer is unavailable.");
    const ends = value.attributes?.finishes_at;
    let autoOffReady = false;
    try {
      const automation = await request(`/api/states/${HA_AUTOMATION}`);
      autoOffReady =
        automation?.entity_id === HA_AUTOMATION && automation.state === "on";
    } catch {
      // Missing/unreadable automation must never be advertised as working auto-off.
    }
    return {
      state: value.state,
      autoOffReady,
      finishesAt:
        typeof ends === "string" && Number.isFinite(Date.parse(ends))
          ? ends
          : null,
    };
  }

  async function timerControl(body, beforeWrite = () => {}) {
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => !["action", "minutes"].includes(key)) ||
      !["start", "cancel"].includes(body.action) ||
      (body.action === "start" &&
        ![5, 15, 30, 60, 120].includes(body.minutes)) ||
      (body.action === "cancel" && body.minutes !== undefined)
    )
      throw failure(
        "Choose a 5, 15, 30, 60 or 120 minute SkyShade timer, or cancel it.",
        400,
      );
    const timer = await timerState();
    if (body.action === "start" && !timer.autoOffReady)
      throw failure(
        "SkyShade auto-off is unavailable or disabled in Home Assistant. No timer was started.",
      );
    if (body.action === "cancel" && timer.state === "idle") return timer;
    beforeWrite();
    try {
      await request(
        `/api/services/timer/${body.action}`,
        {
          entity_id: HA_TIMER,
          ...(body.action === "start" ? { duration: body.minutes * 60 } : {}),
        },
        "service",
      );
      const confirmed = await timerState();
      if (
        confirmed.state !== (body.action === "start" ? "active" : "idle") ||
        (body.action === "start" && !confirmed.autoOffReady)
      )
        throw failure("Home Assistant has not confirmed the timer change.");
      return confirmed;
    } catch {
      throw Object.assign(
        failure(
          "The timer request could not be confirmed. Check its status before retrying.",
        ),
        { mayHaveChanged: true },
      );
    }
  }

  return {
    ...(cameraEntity || discoverCamera ? { camera, resolveCamera } : {}),
    state,
    execute,
    timerState,
    timerControl,
    run(work) {
      const queuedAt = Date.now();
      const next = queue.then(() => {
        if (Date.now() - queuedAt > 10000)
          throw failure(
            "Another lamp command took too long. This request was not sent; check the lamp before trying again.",
            409,
          );
        return work();
      });
      queue = next.catch(() => {});
      return next;
    },
  };
}
