import { createHomeAssistant } from "../server/home-assistant.js";
import { planLiveRequest } from "../server/live-planner.js";
import { manualValidations } from "./manual-controls.js";

// This adapter exists only in the opt-in static build. Never seed it with
// environment credentials: the owner enters a token in their own browser.
export const CONNECTION_KEY = "ukkei-browser-ha-v1";
const REVISION_KEY = "ukkei-browser-ha-revision";
// A unique revision, not an auth secret. getRandomValues also works on HTTP,
// so a locally served showcase can always forget previously saved credentials.
const newRevision = () => crypto.getRandomValues(new Uint32Array(4)).join("-");
function changeCredentials(work, requireLock = false) {
  if (globalThis.navigator?.locks)
    return globalThis.navigator.locks.request(CONNECTION_KEY, async () =>
      work(),
    );
  if (requireLock && typeof window !== "undefined")
    throw new Error(
      "Use a current browser with secure connection-storage support.",
    );
  return Promise.resolve().then(work);
}
export function createBrowserLive({
  storage,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!storage) {
    try {
      storage = globalThis.localStorage;
    } catch {}
    storage ||= {
      getItem: () => null,
      removeItem() {},
      setItem() {
        throw new Error("Storage unavailable");
      },
    };
  }
  let cached, instance, selectedRevision;
  function load() {
    try {
      const value = JSON.parse(storage.getItem(CONNECTION_KEY));
      if (
        typeof value?.origin === "string" &&
        typeof value.token === "string" &&
        value.token
      )
        return value;
    } catch {}
    return null;
  }
  function backend(config) {
    try {
      return createHomeAssistant(
        {
          DEVICE_BACKEND: "home_assistant",
          HA_BASE_URL: config.origin,
          HA_TOKEN: config.token,
        },
        fetchImpl,
      );
    } catch {
      throw new Error(
        "Enter a Home Assistant address (origin only) and a valid access token.",
      );
    }
  }
  function current() {
    // Re-read for every action: forgetting this browser also locks other tabs.
    const config = load();
    if (!config)
      throw Object.assign(
        new Error("Add your Home Assistant connection in Settings first."),
        { status: 401 },
      );
    const serialized = JSON.stringify(config);
    if (
      !instance ||
      serialized !== cached ||
      storage.getItem(REVISION_KEY) !== selectedRevision
    )
      throw Object.assign(
        new Error(
          "The Home Assistant connection changed. Choose Live again to reconnect.",
        ),
        { status: 401 },
      );
    return instance;
  }
  function stillCurrent(ha) {
    if (current() !== ha)
      throw Object.assign(new Error("Choose Live again to reconnect."), {
        status: 401,
      });
  }
  return {
    connect() {
      const config = load();
      if (!config)
        throw Object.assign(
          new Error("Add your Home Assistant connection in Settings first."),
          { status: 401 },
        );
      instance = backend(config);
      cached = JSON.stringify(config);
      selectedRevision = storage.getItem(REVISION_KEY);
    },
    settings() {
      const config = load();
      return { configured: Boolean(config), origin: config?.origin || "" };
    },
    async testAndSave(origin, token) {
      const revision = storage.getItem(REVISION_KEY);
      const previous = load();
      let normalized;
      try {
        normalized = new URL(origin.trim()).origin;
      } catch {
        throw new Error(
          "Enter your Home Assistant address, including http:// or https://.",
        );
      }
      // Never send a saved token to a changed address without fresh entry.
      token =
        token.trim() || (previous?.origin === normalized ? previous.token : "");
      const config = { origin: origin.trim(), token };
      const ha = backend(config);
      try {
        await ha.state();
      } catch (error) {
        if (error.code === "HA_LAMP_UNAVAILABLE")
          throw new Error(
            "Home Assistant is reachable, but your bedroom SkyShade is unavailable. Check the lamp’s power and connection, then try again.",
          );
        throw new Error(
          "Cannot read the bedroom SkyShade. Check the address, token, CORS and this browser’s network access.",
        );
      }
      await changeCredentials(() => {
        if (storage.getItem(REVISION_KEY) !== revision)
          throw new Error(
            "The connection changed while testing. Nothing was saved; test again if intended.",
          );
        try {
          storage.setItem(REVISION_KEY, newRevision());
          storage.setItem(
            CONNECTION_KEY,
            JSON.stringify({ origin: normalized, token }),
          );
        } catch {
          throw new Error("This browser could not save the connection.");
        }
      }, true);
      cached = undefined;
    },
    async forget() {
      await changeCredentials(() => {
        storage.setItem(REVISION_KEY, newRevision());
        storage.removeItem(CONNECTION_KEY);
      });
      cached = undefined;
      instance = undefined;
    },
    async request(path, body) {
      if (path === "/api/health")
        return {
          ok: true,
          liveEnabled: Boolean(load()),
          authRequired: false,
          authenticated: Boolean(load()),
        };
      if (path === "/api/session/logout") {
        await this.forget();
        return { ok: true };
      }
      if (
        ![
          "/api/live/state",
          "/api/live/control",
          "/api/live/chat",
          "/api/live/timer",
        ].includes(path)
      )
        throw new Error("This connection is disabled.");
      const ha = current();
      if (path === "/api/live/timer" && !body) {
        const timer = await ha.timerState();
        stillCurrent(ha);
        return { timer };
      }
      if (path === "/api/live/state") {
        const light = await ha.state();
        stillCurrent(ha);
        return { live: true, light };
      }
      return ha.run(async () => {
        stillCurrent(ha);
        if (path === "/api/live/timer")
          return { timer: await ha.timerControl(body, () => stillCurrent(ha)) };
        if (path === "/api/live/control") {
          const validations = manualValidations(body);
          return {
            ok: true,
            live: true,
            executed: true,
            light: await ha.execute(validations),
          };
        }
        const light = await ha.state();
        stillCurrent(ha);
        const plan = planLiveRequest(body, light);
        if (!plan.ok) return { ...plan, live: true, light, executed: false };
        const executed = plan.toolResults.length > 0;
        return {
          ...plan,
          live: true,
          executed,
          light: executed
            ? await ha.execute(plan.toolResults.map((t) => t.validation))
            : light,
          reply: executed
            ? "Command sent to your real bedroom SkyShade. Its current Home Assistant state is shown here."
            : plan.reply,
        };
      });
    },
  };
}
