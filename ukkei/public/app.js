const SHOWCASE =
  typeof __UKKEI_SHOWCASE__ !== "undefined" && __UKKEI_SHOWCASE__;
const IOS_DEMO =
  typeof __UKKEI_IOS_DEMO__ !== "undefined" && __UKKEI_IOS_DEMO__;
const BROWSER_LIVE = SHOWCASE && !IOS_DEMO;
const browserLive =
  typeof __UKKEI_IOS_DEMO__ !== "undefined" && __UKKEI_IOS_DEMO__
    ? null
    : SHOWCASE
      ? (await import("../shared/browser-live.js")).createBrowserLive()
      : null;
const demoPlanner = SHOWCASE ? await import("../shared/demo-planner.js") : null;
import { LIGHT_SCENES, DEFAULT_HA_ORIGIN } from "./light-scenes.js";
import { playCameraHls } from "./camera-playback.js";
import { playCameraWebRtc } from "./camera-webrtc.js";
let liveTimer = null;
import {
  settleChatState,
  overdueSchedules,
  scheduleDueAt,
  matchesScheduleCancellation,
} from "./demo-state.js";

const icons = {
  camera:
    '<rect x="3" y="6" width="18" height="15" rx="3"/><path d="m8 6 2-3h4l2 3"/><circle cx="12" cy="13" r="4"/>',
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
  rooms:
    '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  spark:
    '<path d="m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7Z"/><path d="M20 2v4m-2-2h4"/>',
  activity: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings:
    '<path d="m9 3-1 3-3 1-2 4 2 2v4l4 3 3-1 3 1 4-3v-4l2-2-2-4-3-1-1-3Z"/><circle cx="12" cy="12" r="3"/>',
  light:
    '<path d="M9 18h6m-6 3h6M8 14a6 6 0 1 1 8 0c-1 .8-1 1-1 2H9c0-1 0-1.2-1-2Z"/>',
  fan: '<path d="M12 11C3-3 0 13 10 13M13 12c16-3 3-13 0-3m-1 4c-7 15 10 12 2 1"/><circle cx="12" cy="12" r="2"/>',
  plug: '<path d="M8 3v5m8-5v5M6 8h12v5a6 6 0 0 1-12 0Zm6 11v3"/>',
  fridge:
    '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M5 9h14M8 5v1m0 7v3"/>',
  kettle:
    '<path d="M5 9h11l2 11H3Zm1-3h8m3 4h2a3 3 0 0 1-1 6M5 10 1 7m8-5v1m4-1v1"/>',
  heater:
    '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 8v8m5-8v8m5-8v8M6 21v-2m12 2v-2"/>',
  washer:
    '<rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="14" r="5"/><path d="M4 7h16M7 5h1m3 0h1m-4 9c3-3 5 3 8 0"/>',
  moon: '<path d="M20 14a8 8 0 0 1-10-10A9 9 0 1 0 20 14Z"/>',
  movie:
    '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="m8 5 3 4m3-4 3 4M3 10h18m-11 3 5 2-5 2Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  back: '<path d="M19 12H5m5-5-5 5 5 5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  shield:
    '<path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6Z"/><path d="m8 12 3 3 5-6"/>',
  bed: '<path d="M3 18v3m18-3v3M3 18h18v-6H3Zm2-6V5h14v7M8 9h3m2 0h3"/>',
  sofa: '<path d="M4 11V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4M4 11a2 2 0 0 0-2 2v5h20v-5a2 2 0 0 0-4 0v2H6v-2a2 2 0 0 0-2-2Zm1 7v3m14-3v3"/>',
  send: '<path d="m12 19 0-14m-6 6 6-6 6 6"/>',
  undo: '<path d="m8 4-5 5 5 5M3 9h11a7 7 0 0 1 0 14"/>',
  power: '<path d="M12 2v9M6 5a9 9 0 1 0 12 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5h4"/>',
};
const icon = (name, cls = "") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.plug}</svg>`;
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function uid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
const defaultState = () => ({
  version: 1,
  home: "My home",
  devices: [
    {
      id: "skyshade_bedroom",
      name: "Skyshade light",
      room: "Bedroom",
      kind: "light",
      on: true,
      brightness: 75,
      kelvin: 4000,
      color: "#fff4e4",
      mode: "white",
      connection: "smart",
    },
    {
      id: "fan",
      name: "Fan",
      room: "Bedroom",
      kind: "fan",
      on: false,
      connection: "retrofit",
    },
    {
      id: "plug",
      name: "Smart plug",
      room: "Kitchen",
      kind: "plug",
      on: true,
      connection: "smart",
    },
    {
      id: "fridge",
      name: "Fridge",
      room: "Kitchen",
      kind: "fridge",
      on: true,
      connection: "retrofit",
    },
    {
      id: "kettle",
      name: "Kettle",
      room: "Kitchen",
      kind: "kettle",
      on: false,
      connection: "retrofit",
    },
    {
      id: "skyshade_living",
      name: "Skyshade light",
      room: "Living room",
      kind: "light",
      on: true,
      brightness: 55,
      kelvin: 3000,
      color: "#ffd7a8",
      mode: "white",
      connection: "smart",
    },
    {
      id: "heater",
      name: "Heater",
      room: "Living room",
      kind: "heater",
      on: false,
      connection: "retrofit",
    },
    {
      id: "washer",
      name: "Washing machine",
      room: "Utility",
      kind: "washer",
      on: false,
      connection: "retrofit",
    },
  ],
  schedules: [],
  activity: [],
  messages: [],
  undo: null,
});
const KEY = "ukkei-independent-v1";
let state;
try {
  state = JSON.parse(localStorage.getItem(KEY));
  if (state?.version !== 1 || !Array.isArray(state.devices)) state = null;
} catch {}
state ||= defaultState();
let view = "home",
  room = "All rooms",
  selected = null,
  busy = false,
  toastTimer;
let connectionMode = "demo",
  liveCameraEnabled = false,
  liveLamp = null,
  liveError = "",
  livePending = null,
  liveVersion = 0;
let liveDraft = "";
let liveMessages = [],
  liveActivity = [];
let liveSliderActive = false;
const queuedSliders = new Map();
const isLive = () => connectionMode === "live";
const isRealLamp = (id) => isLive() && id === "skyshade_bedroom";
const visibleDevice = (d) =>
  d && isRealLamp(d.id) ? { ...d, ...liveLamp, ...livePending?.changes } : d;
const app = document.querySelector("#app"),
  modal = document.querySelector("#modal");
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    toast(
      "Storage is full or unavailable. Changes may not survive closing this tab.",
    );
  }
}
function toast(message) {
  const el = document.querySelector("#toast");
  el.textContent = message;
  el.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("visible"), 3500);
}
function log(text, type = "power") {
  state.activity.unshift({ id: uid(), text, type, at: Date.now() });
  state.activity = state.activity.slice(0, 100);
}
function snapshot() {
  state.undo = {
    devices: structuredClone(state.devices),
    schedules: structuredClone(state.schedules),
  };
}
function undo() {
  if (isLive())
    return toast("Undo is demo-only. Send a new lamp command in Live mode.");
  if (!state.undo) return toast("Nothing to undo yet.");
  const old = state.undo;
  state.devices = old.devices;
  state.schedules = old.schedules;
  state.undo = null;
  log("Undid the last device or schedule change", "undo");
  save();
  render();
  toast("Last change undone");
}
function rooms() {
  return [...new Set(state.devices.map((d) => d.room))];
}
function device(id) {
  return state.devices.find((d) => d.id === id);
}
function nav(next) {
  view = next;
  selected = null;
  room = "All rooms";
  location.hash = next;
  render();
  window.scrollTo({ top: 0 });
}
const roomIcon = (r) =>
  ({
    Bedroom: "bed",
    "Living room": "sofa",
    Kitchen: "kettle",
    Utility: "washer",
  })[r] || "home";
const time = (at) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const date = (at) =>
  new Date(at).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
let activeSlider = null,
  deferredRender = false;
function modeSwitch() {
  return `<div class="mode-switch" role="group" aria-label="Device connection mode">${[
    ["demo", "Demo"],
    ["live", "Live"],
  ].map(([mode, label]) => `<button type="button" data-action="${mode}" aria-pressed="${mode === connectionMode}">${label}</button>`).join("")}</div>`;
}
function render() {
  if (activeSlider?.el.isConnected) {
    deferredRender = true;
    return;
  }
  deferredRender = false;
  const pages = [
    ["home", "Home", "home"],
    ["rooms", "Rooms", "rooms"],
    ["cameras", "Cameras", "camera"],
    ["assistant", "Assistant", "spark"],
    ["desk", "Desk cat", "spark"],
    ["activity", "Activity", "activity"],
    ["settings", "Settings", "settings"],
  ];
  app.innerHTML = `<div class="layout"><aside class="sidebar"><a class="brand" href="#home" data-nav="home"><span class="brand-mark">${icon("home")}</span><div><span class="brand-name">Ukkei</span><small>Your home in your hands</small></div></a><div class="nav-label">Your space</div><nav class="nav" aria-label="Main navigation">${pages.map(([id, label, i]) => `<button data-nav="${id}" class="${view === id ? "active" : ""}" ${view === id ? 'aria-current="page"' : ""}>${icon(i)}<span>${label}</span></button>`).join("")}</nav><div class="sidebar-bottom"><div class="demo-note"><strong class="inline-icon">${icon("shield")} A safe space to try</strong>All devices are simulated.<br>Nothing touches your real home.</div><a href="https://app.devin.ai/sessions/059f903052ad4c7e8e196113705dd288" target="_blank" rel="noopener">Built independently · Request changes ↗</a></div></aside><main id="main"><header class="topbar"><div class="home-label"><span>${icon("home")}</span><div><b>${esc(state.home)}</b><small>Your personal space</small></div></div><a href="#home" data-nav="home" class="mobile-brand"><span class="brand-mark">${icon("home")}</span><span class="brand-name">Ukkei</span></a>${modeSwitch()}</header>${selected ? detailPage() : ({ home: homePage, rooms: roomsPage, cameras: camerasPage, assistant: chatPage, desk: deskPage, activity: activityPage, settings: settingsPage }[view] || homePage)()}<footer class="footer"><span>Ukkei prototype · Mock devices only<br>Your demo is saved in this browser.</span><a href="https://app.devin.ai/sessions/059f903052ad4c7e8e196113705dd288" target="_blank" rel="noopener">Have an idea? Request changes ↗</a></footer></main></div>`;
  renderMode();
  syncLiveCamera();
  if (
    !(typeof __UKKEI_IOS_DEMO__ !== "undefined" && __UKKEI_IOS_DEMO__) &&
    SHOWCASE && view === "settings"
  ) renderBrowserSettings();
  bind();
  if (view === "assistant")
    document.querySelector(".messages")?.scrollTo({ top: 99999 });
}
function renderMode() {
  if (IOS_DEMO) {
    app.querySelector(".mode-switch").remove();
    app.querySelectorAll('a[target="_blank"]').forEach((link) => link.remove());
    if (view === "settings") {
      app.querySelector('.settings-grid [data-action="live"]').remove();
      app.querySelector(".settings-grid .panel:nth-child(2) .callout").textContent =
        "All devices are simulated here. Use the iPhone app’s Live picker to open your protected Ukkei server.";
      app.querySelector(".settings-grid .panel:last-child .settings-row:last-of-type").remove();
      app.querySelector(".settings-grid .panel:last-child .hint").textContent =
        "This Demo works offline in the iPhone app.";
    }
    return;
  }
  if (!isLive()) {
    app.querySelector(".topbar").insertAdjacentHTML(
      "afterend",
      '<p class="mode-status" role="status">Demo mode: sample devices, try anything</p>',
    );
    const note = app.querySelector(
      ".settings-grid .panel:nth-child(2) .callout",
    );
    if (note) {
      note.textContent = SHOWCASE
        ? "Demo never changes your real home. Optionally configure Home Assistant below to connect only your bedroom SkyShade."
        : "Demo never changes your real home. Choose Live to connect to your approved devices, when the server connection is available.";
      if (!SHOWCASE)
        note.parentElement.insertAdjacentHTML(
          "beforeend",
          '<button class="btn secondary" data-action="signout" style="margin-top:12px">Lock real lamp controls</button>',
        );
    }
    return;
  }
  const liveDevices = liveCameraEnabled ? "Bedroom SkyShade and Jooan camera" : "Bedroom SkyShade";
  const deviceNote = liveCameraEnabled
    ? "The Jooan camera is view-only on Live Home. Other devices and cameras remain simulated."
    : "Only your bedroom lamp is real. Other devices and cameras remain simulated.";
  app.querySelector(".demo-note").innerHTML =
    `<strong>Live · ${liveDevices}</strong>${deviceNote}`;
  app.querySelector(".footer span").textContent =
    `Live · ${liveDevices} · ${SHOWCASE ? "Reloading returns to Demo." : "Sign out in Settings on a shared device."}`;
  const homeNote = app.querySelector(".hero-copy small");
  if (homeNote)
    homeNote.textContent =
      "Live bedroom SkyShade · Other appliances are simulated";
  const teaserHint = app.querySelector(".assistant-teaser .hint");
  if (teaserHint)
    teaserHint.textContent =
      "Built-in commands control your real bedroom SkyShade. No paid AI is used.";
  const guide = app.querySelector(".guide p");
  if (guide)
    guide.textContent =
      "Only your bedroom SkyShade is real. All other appliances and retrofit ideas remain simulated.";
  app
    .querySelector(".topbar")
    .insertAdjacentHTML(
      "afterend",
      `<p class="mode-status mode-status-live" role="status"><strong>Live · ${liveDevices}</strong><br>${liveError ? "Lamp connection unavailable. Showing last known state; lamp controls are paused while reconnecting." : deviceNote}</p>`,
    );
  app.querySelectorAll(".device[data-device]").forEach((card) => {
    const badge = card.querySelector(".badge");
    if (badge)
      badge.textContent = isRealLamp(card.dataset.device)
        ? "Live SkyShade"
        : "Demo device";
  });
  app
    .querySelectorAll(
      '[data-scene],[data-schedule],[data-run],[data-cancel],[data-rename],[data-action="undo"]',
    )
    .forEach((el) => {
      el.disabled = true;
      el.title = "Available in Demo mode only";
    });
  if (liveError)
    app
      .querySelectorAll(
        '[data-toggle="skyshade_bedroom"],[data-bright="skyshade_bedroom"],[data-temp="skyshade_bedroom"],[data-color^="skyshade_bedroom|"],[data-custom-color="skyshade_bedroom"],[data-warmth],[data-lamp-preset],[data-timer-minutes],[data-timer-cancel]',
      )
      .forEach((el) => {
        el.disabled = true;
      });
  if (selected === "skyshade_bedroom") {
    app.querySelector(".page-title p").textContent =
      "Bedroom · Real SkyShade · Home Assistant";
    app.querySelector(".detail-layout > aside").innerHTML =
      '<section class="panel"><h2>Real lamp controls</h2><p>Changes here reach your bedroom SkyShade. Scenes and the sleep timer are on Live Home. Undo and other schedules stay in Demo.</p><button class="btn secondary" data-nav="home">Open Live Home</button></section>';
  }
  if (view === "settings") {
    const panel = [...app.querySelectorAll(".panel")].find(
      (el) => el.querySelector("h2")?.textContent === "Connections",
    );
    panel.innerHTML =
      `<h2>Connections</h2><div class="settings-row"><span>Device backend</span><b>Live · ${liveDevices}</b></div><div class="settings-row"><span>Home Assistant</span><b>Connected</b></div><div class="settings-row"><span>Assistant</span><b>Built-in parser</b></div><div class="callout">${deviceNote} Manual controls and the sleep timer are on Live Home.</div><div class="form-actions"><button class="btn secondary" data-action="demo">Return to Demo</button><button class="btn secondary" data-action="signout">Sign out of Live</button></div>`;
  }
  if (view === "activity")
    app.querySelector(".page-title p").textContent =
      "Real SkyShade activity in this tab. Demo history is separate.";
}
function renderBrowserSettings() {
  const panel = [...app.querySelectorAll(".panel")].find(
    (el) => el.querySelector("h2")?.textContent === "Connections",
  );
  if (!panel) return;
  const config = browserLive.settings();
  const connectionStatus = isLive()
    ? liveError
      ? "Reconnecting. Showing the last known lamp state."
      : "Live is connected in this tab. Only your bedroom SkyShade is real."
    : config.configured
      ? "Connection saved on this browser. Choose Live when ready."
      : "No connection saved. All controls are simulated.";
  panel.innerHTML = `<h2>Connections</h2><p>Demo works without an account. Optionally connect your bedroom SkyShade through Home Assistant.</p><div class="callout">Only your bedroom SkyShade can be real. Cameras and all other appliances stay simulated.</div><form id="browser-ha-form"><label class="field">Home Assistant address<input name="origin" type="url" placeholder="https://your-home-assistant.example" value="${esc(config.origin || DEFAULT_HA_ORIGIN)}" autocomplete="off" required></label><label class="field">Long-lived access token<input name="token" type="password" placeholder="${config.configured ? "Saved · leave blank to keep" : "Paste your Home Assistant token"}" autocomplete="off" spellcheck="false" ${config.configured ? "" : "required"}></label><p class="hint">Saved only in this browser. Use a device you trust. Your browser must reach Home Assistant, and HA must allow this site’s origin: <code>${esc(location.origin)}</code>.</p><p class="hint">An HTTPS HA address works best. CORS alone does not make a private address reachable or bypass browser security.</p><p class="hint">If your browser asks for local-network access, allow it, then select Test &amp; save again.</p><p class="hint" id="ha-connection-status" role="status">${connectionStatus}</p><div class="form-actions"><button class="btn" type="submit">Test & save</button>${isLive() ? '<button type="button" class="btn secondary" data-action="demo">Return to Demo</button>' : ""}${config.configured ? '<button type="button" class="btn secondary" id="forget-browser-ha">Forget connection</button>' : ""}</div></form>`;
  panel.querySelector("#browser-ha-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = panel.querySelector("#ha-connection-status");
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    status.textContent = "Checking only your bedroom SkyShade…";
    try {
      await browserLive.testAndSave(
        form.elements.origin.value,
        form.elements.token.value,
      );
      form.elements.token.value = "";
      enterDemo();
      render();
      toast(
        "Connection saved on this browser. Choose Live to control your SkyShade.",
      );
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
  panel
    .querySelector("#forget-browser-ha")
    ?.addEventListener("click", async () => {
      try {
        await browserLive.forget();
        enterDemo(true);
        render();
        toast("Connection forgotten. All controls are simulated.");
      } catch {
        toast("Connection could not be forgotten. Please try again.");
      }
    });
}
async function liveFetch(path, body) {
  if (IOS_DEMO) throw new Error("Live is unavailable in this Demo.");
  if (BROWSER_LIVE) return browserLive.request(path, body);
  let response;
  try {
    response = await fetch(path, {
      method: body ? "POST" : "GET",
      ...(body
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
      signal: AbortSignal.timeout(45000),
    });
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(
        new Error(data.error || "Could not confirm the lamp connection."),
        { fromServer: true, status: response.status },
      );
    return data;
  } catch (error) {
    if (body && path.startsWith("/api/live/") && !error.fromServer)
      throw new Error(
        "The real lamp command could not be confirmed and may have taken effect. Check the lamp before retrying.",
      );
    throw error;
  }
}
async function connectLive({ password, dialog } = {}) {
  const version = ++liveVersion;
  if (BROWSER_LIVE) browserLive.connect();
  if (password !== undefined)
    await liveFetch("/api/session/login", { password });
  const data = await liveFetch("/api/live/state");
  if ((dialog && !modal.open) || version !== liveVersion) return false;
  liveLamp = data.light;
  liveCameraEnabled = !SHOWCASE && data.cameraEnabled === true;
  connectionMode = "live";
  liveError = "";
  liveMessages = [];
  liveActivity = [];
  if (dialog) modal.close();
  return true;
}
async function submitLive(event) {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const password = new FormData(event.currentTarget).get("password") ?? undefined;
  const button = document.querySelector("#connect-live");
  const errorLabel = document.querySelector("#live-connect-error");
  const label = button.textContent;
  errorLabel.textContent = "";
  button.disabled = true;
  button.textContent = "Connecting…";
  let connected;
  try {
    connected = await connectLive({ password, dialog: true });
  } catch (error) {
    if (modal.open) errorLabel.textContent = error.message;
    else toast(error.message);
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = label;
    if (connected) nav("home");
    else if (app.querySelector(".mode-switch button:disabled")) render();
  }
}
function enterDemo(force = false) {
  if (busy && force !== true) return;
  if (!isLive() && force !== true) return;
  const timerRunning = liveTimer?.state === "active";
  liveVersion++;
  connectionMode = "demo";
  liveCameraEnabled = false;
  liveLamp = null;
  livePending = null;
  liveError = "";
  liveTimer = null;
  render();
  toast(
    timerRunning
      ? "Demo selected. Your real sleep timer keeps running in Home Assistant; cancel it in Live."
      : "Demo mode. Nothing here changes your real home.",
  );
}
async function signOut() {
  if (busy) return;
  busy = true;
  render();
  try {
    await liveFetch("/api/session/logout", {});
    busy = false;
    enterDemo();
    toast("Signed out. Real lamp controls are locked.");
  } catch (error) {
    toast("Sign-out could not be confirmed. Please try again.");
  } finally {
    busy = false;
    render();
  }
}
async function refreshLive() {
  if (!isLive() || busy || view === "settings") return;
  const version = liveVersion;
  const before = JSON.stringify([liveLamp, liveError, livePending, liveTimer, liveCameraEnabled]);
  try {
    const data = await liveFetch("/api/live/state");
    let timer;
    try {
      timer = (await liveFetch("/api/live/timer")).timer;
    } catch (error) {
      if (error.status === 401) throw error;
      timer = { state: "unavailable" };
    }
    if (version !== liveVersion || !isLive() || busy) return;
    if (
      activeSlider ||
      document.activeElement?.matches('input[type="range"],input[type="color"]')
    )
      return;
    liveLamp = data.light;
    liveCameraEnabled = !SHOWCASE && data.cameraEnabled === true;
    liveTimer = timer;
    if (
      livePending &&
      (pendingMatches(liveLamp) || Date.now() > livePending.until)
    ) {
      if (!pendingMatches(liveLamp))
        toast(
          "The lamp has not confirmed that value. Showing its reported state.",
        );
      livePending = null;
    }
    liveError = "";
  } catch (error) {
    if (version !== liveVersion || !isLive() || busy) return;
    if (error.status === 401) {
      enterDemo(true);
      toast(error.message);
      return;
    }
    liveError = "unavailable";
  }
  if (
    before !== JSON.stringify([liveLamp, liveError, livePending, liveTimer, liveCameraEnabled]) &&
    view !== "cameras" &&
    !modal.open &&
    !document.activeElement?.matches("#home-form input")
  ) {
    const active = document.activeElement;
    const chatFocused = active?.matches('#chat-form input[name="message"]');
    const cursor = chatFocused ? active.selectionStart : null;
    render();
    const input = document.querySelector('#chat-form input[name="message"]');
    if (chatFocused && input && !input.disabled) {
      input.focus();
      input.setSelectionRange(cursor, cursor);
    }
  }
}
function logLive(text) {
  liveActivity.unshift({ id: uid(), text, type: "light", at: Date.now() });
  liveActivity = liveActivity.slice(0, 100);
}
function pendingMatches(light) {
  return (
    !livePending ||
    Object.entries(livePending.changes).every(([key, value]) =>
      typeof value === "number"
        ? Math.abs(light[key] - value) <= (key === "kelvin" ? 100 : 1)
        : light[key] === value,
    )
  );
}
async function liveControl(tool, args) {
  if (!isLive()) return;
  const slider = ["light_set_brightness", "light_set_color_temp"].includes(
    tool,
  );
  const scene =
    tool === "preset" && Object.hasOwn(LIGHT_SCENES, args.preset)
      ? LIGHT_SCENES[args.preset]
      : null;
  const changes = scene
    ? { brightness: scene.brightness, kelvin: scene.kelvin }
    : tool === "light_set_brightness"
      ? { brightness: args.brightness_pct }
      : tool === "light_set_color_temp"
        ? { kelvin: args.kelvin }
        : {};
  if (busy) {
    if (slider && liveSliderActive) {
      queuedSliders.delete(tool);
      queuedSliders.set(tool, args);
      livePending = {
        changes: { ...livePending?.changes, ...changes },
        until: Date.now() + 60000,
      };
      syncRequestedSliders();
      toast(
        "Latest slider position queued; finishing the earlier lamp change.",
      );
    }
    return;
  }
  if (liveError)
    return toast("Home Assistant is reconnecting. Live controls are paused.");
  busy = true;
  liveSliderActive = slider;
  livePending = Object.keys(changes).length
    ? {
        changes: { ...livePending?.changes, ...changes },
        until: Date.now() + 60000,
      }
    : null;
  liveVersion++;
  if (slider) {
    document.querySelectorAll("button,input").forEach((el) => {
      el.disabled = !(
        el.dataset.bright === "skyshade_bedroom" ||
        el.dataset.temp === "skyshade_bedroom"
      );
    });
    syncRequestedSliders();
    toast("Sending your lamp position… You can keep adjusting the sliders.");
  } else render();
  let confirmed = false;
  try {
    const data = await liveFetch(
      "/api/live/control",
      tool === "preset"
        ? { preset: args.preset }
        : {
            tool,
            arguments: { ...args, device_id: "skyshade_bedroom" },
          },
    );
    liveLamp = data.light;
    confirmed = true;
    if (pendingMatches(liveLamp)) livePending = null;
    logLive("Sent a real SkyShade lamp control through Home Assistant");
    toast("Sent to your real SkyShade.");
  } catch (error) {
    const discarded = queuedSliders.size > 0;
    queuedSliders.clear();
    livePending = null;
    liveError = "unavailable";
    if (error.status === 401) enterDemo(true);
    toast(
      error.message +
        (discarded ? " Queued slider positions were not sent." : ""),
    );
  } finally {
    busy = false;
    liveVersion++;
    if (confirmed && queuedSliders.size && isLive()) {
      const [nextTool, nextArgs] = queuedSliders.entries().next().value;
      queuedSliders.delete(nextTool);
      return liveControl(nextTool, nextArgs);
    }
    liveSliderActive = false;
    render();
  }
}
async function sendLiveChat(message) {
  if (liveError)
    return toast("Home Assistant is reconnecting. Live controls are paused.");
  liveMessages.push({
    role: "user",
    content: message,
    at: Date.now(),
    live: true,
  });
  liveDraft = "";
  busy = true;
  liveVersion++;
  render();
  try {
    const result = await liveFetch("/api/live/chat", {
      message,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    liveLamp = result.light;
    liveMessages.push({
      role: "assistant",
      content: result.reply,
      at: Date.now(),
      live: true,
    });
    if (result.executed)
      logLive("Sent a real SkyShade chat command through Home Assistant");
  } catch (error) {
    liveMessages.push({
      role: "assistant",
      content: error.message,
      at: Date.now(),
      live: true,
    });
    if (error.status === 401) {
      enterDemo(true);
      toast(error.message);
    }
  } finally {
    liveMessages = liveMessages.slice(-80);
    busy = false;
    liveVersion++;
    render();
    if (view === "assistant") document.querySelector("[name=message]")?.focus();
  }
}
function heading(title, description, action = "") {
  return `<div class="page-title"><div><div class="eyebrow">${esc(state.home)} · ${isLive() ? "Live SkyShade" : "Demo"}</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</div>`;
}
function addButton() {
  return `<button class="btn secondary" data-action="add" aria-label="Add appliance">${icon("plus")} Add appliance</button>`;
}
function heroArt() {
  return '<div class="hero-art" aria-hidden="true"><div class="arch"></div><div class="moon"></div><div class="window-line"></div><div class="table-art"></div><div class="lamp-stem"></div><div class="lamp-base"></div><div class="lamp-shade"></div><div class="plant"></div><div class="leaf"></div><div class="leaf two"></div></div>';
}
function camerasPage() {
  // Trusted, same-origin UI: this frame isolates CSS, while its CSP blocks connections.
  return `<section class="camera-page" aria-label="Security cameras"><iframe class="camera-frame" title="Simulated security cameras" src="${SHOWCASE ? "./" : "/"}cameras/index.html" allow="camera 'none'; microphone 'none'; geolocation 'none'"></iframe></section>`;
}
let liveCamera;
let closingCameraStream = Promise.resolve();
function syncLiveCamera() {
  const slot = app.querySelector("[data-live-camera]");
  if (!slot) {
    liveCamera?.stop();
    liveCamera = undefined;
    return;
  }
  if (!liveCamera) {
    const panel = document.createElement("section");
    panel.className = "panel live-camera-panel";
    panel.setAttribute("aria-label", "Jooan camera");
    panel.innerHTML = '<h2>Jooan CAM720</h2><p class="quiet">Home Assistant · View only</p><video aria-label="Jooan CAM720 camera view" muted autoplay playsinline hidden></video><img alt="" hidden><p class="hint" role="status">Connecting to camera…</p>';
    const image = panel.querySelector("img");
    const video = panel.querySelector("video");
    video.muted = true;
    const status = panel.querySelector('[role="status"]');
    const streamView = uid();
    const lifetime = new AbortController();
    let transport;
    let stopVideo;
    let timer;
    const updateSnapshot = () => {
      image.src = `/api/live/camera?format=snapshot&at=${Date.now()}`;
    };
    const poll = () => {
      clearTimeout(timer);
      timer = setTimeout(updateSnapshot, 5000);
    };
    const stopStream = () => {
      if (transport !== "webrtc" && transport !== "hls" && transport !== "mjpeg") return;
      transport = undefined;
      delete panel.dataset.cameraTransport;
      clearTimeout(timer);
      stopVideo?.();
      stopVideo = undefined;
      video.hidden = true;
      image.removeAttribute("src");
      image.hidden = true;
      closingCameraStream = fetch("/api/live/camera/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ view: streamView }),
        keepalive: true,
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    };
    const useSnapshots = (details, httpStatus = null) => {
      if (transport !== "mjpeg" || lifetime.signal.aborted) return;
      console.warn("[Ukkei camera] MJPEG failed; trying snapshots", {
        type: "mjpeg", details, fatal: true, status: httpStatus,
      });
      stopStream();
      transport = "snapshot";
      status.hidden = false;
      status.textContent = "Live stream unavailable. Trying snapshots…";
      updateSnapshot();
    };
    const watchStream = async () => {
      if (transport !== "mjpeg" || lifetime.signal.aborted) return;
      try {
        const response = await fetch(`/api/live/camera?format=status&view=${streamView}`, {
          signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]),
        });
        if (!response.ok) return useSnapshots("statusRejected", response.status);
        if (!(await response.json()).active) return useSnapshots("streamInactive");
      } catch {
        return useSnapshots("statusUnavailable");
      }
      if (transport === "mjpeg" && !lifetime.signal.aborted)
        timer = setTimeout(watchStream, 3000);
    };
    const startMjpeg = async () => {
      if (transport !== "hls" || lifetime.signal.aborted) return;
      stopStream();
      status.hidden = false;
      status.textContent = "Connecting to camera…";
      await closingCameraStream;
      if (lifetime.signal.aborted) return;
      transport = "mjpeg";
      image.hidden = false;
      image.src = `/api/live/camera?view=${streamView}`;
      timer = setTimeout(watchStream, 3000);
    };
    const startHls = async () => {
      await closingCameraStream;
      if (lifetime.signal.aborted) return;
      transport = "hls";
      video.hidden = false;
      stopVideo = playCameraHls({
        video,
        source: `/api/live/camera/hls/${streamView}/master_playlist.m3u8`,
        onPlaying: () => {
          panel.dataset.cameraTransport = "hls";
          status.hidden = true;
        },
        onFailure: startMjpeg,
      });
    };
    const startVideo = async () => {
      await closingCameraStream;
      if (lifetime.signal.aborted) return;
      transport = "webrtc";
      video.hidden = false;
      stopVideo = playCameraWebRtc({
        video, view: streamView,
        onPlaying: () => {
          panel.dataset.cameraTransport = "webrtc";
          status.hidden = true;
        },
        onFailure: () => {
          if (transport !== "webrtc" || lifetime.signal.aborted) return;
          stopStream();
          status.hidden = false;
          status.textContent = "Connecting to camera…";
          void startHls();
        },
      });
    };
    image.onload = () => {
      if (transport !== "mjpeg" && transport !== "snapshot") return;
      panel.dataset.cameraTransport = transport;
      image.hidden = false;
      status.hidden = transport === "mjpeg";
      if (transport === "snapshot") {
        status.textContent = "Live stream unavailable. Refreshing snapshots.";
        poll();
      }
    };
    image.onerror = () => {
      if (transport === "mjpeg") return useSnapshots("imageLoadFailed");
      if (transport === "snapshot") {
        image.hidden = true;
        status.textContent = "Camera unavailable. Trying again…";
        poll();
      }
    };
    liveCamera = {
      panel,
      stop() {
        lifetime.abort();
        clearTimeout(timer);
        image.onload = image.onerror = null;
        stopStream();
        image.removeAttribute("src");
      },
    };
    void startVideo();
  }
  slot.replaceWith(liveCamera.panel);
}
window.addEventListener("pagehide", () => {
  liveCamera?.stop();
  liveCamera = undefined;
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted && liveCameraEnabled) render();
});
function liveHomePage() {
  const d = visibleDevice(device("skyshade_bedroom"));
  return `${heading("Your connected home.", liveCameraEnabled ? "Bedroom SkyShade · Jooan camera" : "Bedroom SkyShade · 1 connected light")}
    <div class="live-home-grid"><section class="panel live-light-panel" aria-label="Live SkyShade controls">
      <div class="device-top"><div><span class="badge">${liveError ? "Last known state" : "Home Assistant"}</span><h2>Bedroom SkyShade</h2><p class="quiet">${d.on ? "On" : "Off"} · ${d.brightness}% · ${d.mode === "white" ? d.kelvin + " K" : "Colour"}</p></div><button class="toggle" role="switch" aria-checked="${d.on}" data-toggle="skyshade_bedroom" aria-label="Bedroom SkyShade power"></button></div>
      <div class="light-display" style="min-height:170px;--light-color:${esc(d.color)};--light-opacity:${d.on ? d.brightness / 100 : 0}"><div class="glow"></div>${icon("light", "big-bulb")}</div>
      ${lightControls(d)}
    </section><aside class="live-home-side">${liveCameraEnabled ? "<div data-live-camera></div>" : ""}<section class="panel"><h2>Set the mood</h2><p class="quiet">Scenes for this lamp only.</p><div class="lamp-presets">${Object.entries(
      LIGHT_SCENES,
    )
      .map(
        ([id, p]) =>
          `<button class="lamp-preset" data-lamp-preset="${id}"><strong>${esc(p.label)}</strong><small>${p.brightness}% · ${p.kelvin} K</small></button>`,
      )
      .join("")}</div></section>
      ${sleepTimerPanel()}
      <section class="panel"><h2>Prefer to ask?</h2><p class="quiet">The Assistant is here when you want it. All manual controls are on this page.</p><button class="btn secondary wide" data-nav="assistant">${icon("spark")} Open Assistant</button></section>
      <p class="hint">Switch to Demo to explore simulated cameras and other appliances.</p>
    </aside></div>`;
}
function sleepTimerPanel() {
  const active = liveTimer?.state === "active";
  const ready =
    liveTimer?.autoOffReady && liveTimer.state !== "unavailable" && !liveError;
  const status = !liveTimer
    ? "Checking sleep timer…"
    : liveTimer.state === "unavailable"
      ? "Sleep timer is unavailable in Home Assistant."
      : !liveTimer.autoOffReady
        ? "SkyShade auto-off is unavailable or disabled in Home Assistant. Enable it before setting a sleep timer."
        : active
          ? `Turns off at ${liveTimer.finishesAt ? new Date(liveTimer.finishesAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "the end of the timer"}.`
          : liveTimer.state === "paused"
            ? "Sleep timer is paused in Home Assistant."
            : "No sleep timer set.";
  return `<section class="panel sleep-timer" aria-label="SkyShade sleep timer"><h2 class="inline-icon">${icon("moon")} Sleep timer</h2><p class="quiet" role="status">${status}</p><p class="hint">Turn off the bedroom SkyShade in:</p><div class="warmth-presets">${[5, 15, 30, 60, 120].map((minutes) => `<button class="btn secondary small" data-timer-minutes="${minutes}" ${!ready ? "disabled" : ""}>${minutes < 60 ? minutes + " min" : minutes / 60 + " hr"}</button>`).join("")}</div>${active || liveTimer?.state === "paused" ? '<button class="text-link" data-timer-cancel>Cancel sleep timer</button>' : ""}<p class="hint">Runs in Home Assistant, even with this page closed. Home Assistant must stay online. Starting again replaces the previous timer.</p></section>`;
}
async function controlSleepTimer(body) {
  if (!isLive() || busy || liveError) return;
  busy = true;
  const version = ++liveVersion;
  render();
  try {
    const result = await liveFetch("/api/live/timer", body);
    if (version !== liveVersion || !isLive()) return;
    liveTimer = result.timer;
    logLive(
      body.action === "start"
        ? `SkyShade will turn off in ${body.minutes} minutes`
        : "Cancelled the SkyShade sleep timer",
    );
    toast(
      body.action === "start"
        ? "Sleep timer set in Home Assistant."
        : "Sleep timer cancelled. The lamp was not changed.",
    );
  } catch (error) {
    liveTimer = null;
    if (error.status === 401) enterDemo(true);
    toast(error.message);
  } finally {
    busy = false;
    liveVersion++;
    render();
  }
}
function homePage() {
  if (isLive()) return liveHomePage();
  const count = state.devices.map(visibleDevice).filter((d) => d.on).length;
  const hour = new Date().getHours(),
    greet =
      hour < 12
        ? "Good morning"
        : hour < 18
          ? "Good afternoon"
          : "Good evening";
  return `${heading(greet, "A little more comfort. A little less effort.", addButton())}<div class="home-grid"><div><section class="hero" aria-label="Home overview"><div class="hero-copy"><span class="chip">${count ? "A home that feels like you" : "Everything is resting"}</span><h2>Your home,<br>just how you like it.</h2><p>${count} of ${state.devices.length} appliances on.<br>${rooms().length} rooms, all in one place.</p><small style="margin-top:16px">Demo home · No hardware connected</small></div>${heroArt()}</section><section class="camera-launcher panel"><div><h2 class="inline-icon">${icon("camera")} A view of home.</h2><p>Explore simulated cameras, privacy and night vision.</p></div><button class="btn secondary small" data-nav="cameras">View cameras ${icon("arrow")}</button></section><div class="section-head"><h2>Set the mood</h2><small>One tap. Your whole home.</small></div>${scenes()}<div class="section-head"><h2>Your appliances</h2><small>${state.devices.length} in your home</small></div>${filters()}<section class="devices-grid" aria-label="Appliances">${state.devices
    .filter((d) => room === "All rooms" || d.room === room)
    .map(deviceCard)
    .join(
      "",
    )}</section></div><aside class="side-column"><section class="panel assistant-teaser"><div class="sparkle">${icon("spark")}</div><h2>Just ask Ukkei.</h2><p>“Make it warm orange.”<br>A calmer way to control your bedroom Skyshade light.</p><button class="btn" data-nav="assistant">${icon("spark")} Try the assistant ${icon("arrow")}</button><div class="hint">Built-in demo commands. No paid AI or live connection required.</div></section><section class="panel"><div class="panel-head"><h2>Desk lamp</h2>${icon("spark")}</div><p class="quiet">A real lamp on a real desk, not simulated. Your cat watches over it.</p><div class="prompts" style="margin-top:12px">${DESK_BUTTONS.map(([a, l]) => `<button data-desk="${a}">${l}</button>`).join("")}</div><button class="text-link" data-nav="desk" style="margin-top:10px">Open the desk cat ${icon("arrow")}</button></section><section class="panel"><div class="panel-head"><h2>Around your home</h2><button class="text-link" data-nav="activity">View all</button></div>${activityItems(3)}</section><section class="guide"><h3 class="inline-icon">${icon("shield")} Made for a real home</h3><p>Smart devices and retrofit ideas, together. Try every control safely before connecting any hardware.</p></section></aside></div>`;
}
function scenes() {
  return `<section class="scene-list" aria-label="Scenes">${[
    ["goodnight", "moon", "Goodnight", "Let your home rest"],
    ["movie", "movie", "Movie night", "Lights down, feet up"],
    ["morning", "sun", "Morning", "Ease into the day"],
  ]
    .map(
      ([id, i, n, d]) =>
        `<button class="scene" data-scene="${id}">${icon(i)}<strong>${n}</strong><small>${d}</small></button>`,
    )
    .join("")}</section>`;
}
function filters() {
  return `<div class="room-filters" role="group" aria-label="Filter by room">${["All rooms", ...rooms()].map((r) => `<button data-room="${esc(r)}" class="${room === r ? "active" : ""}" aria-pressed="${room === r}">${esc(r)}</button>`).join("")}</div>`;
}
function deviceCard(d) {
  d = visibleDevice(d);
  return `<article class="device ${d.on ? "on" : ""}" data-device="${esc(d.id)}"><div class="device-top"><button class="device-open" data-open="${esc(d.id)}" aria-label="Open ${esc(d.name)} in ${esc(d.room)}"><span class="device-icon">${icon(d.kind)}</span><span><span class="device-name">${esc(d.name)}</span><small>${esc(d.room)}</small></span></button><button class="toggle" role="switch" aria-checked="${d.on}" data-toggle="${esc(d.id)}" aria-label="${esc(d.name)} in ${esc(d.room)} power"></button></div>${d.kind === "light" ? `<div class="brightness-mini">${icon("sun")}<input type="range" min="1" max="100" value="${d.brightness}" data-bright="${esc(d.id)}" aria-label="${esc(d.name)} in ${esc(d.room)} brightness"><output>${d.brightness}%</output></div>` : ""}<div class="device-footer"><span>${d.on ? "On" + (d.kind === "light" ? " · " + (d.mode === "white" ? d.kelvin + " K" : "Colour") : "") : "Off"}</span><span class="badge ${d.connection === "retrofit" ? "retro" : ""}">${d.connection === "retrofit" ? "Retrofit concept" : "Smart device"}</span></div></article>`;
}
function activityItems(limit = 100) {
  const activities = isLive() ? liveActivity : state.activity;
  return activities.length
    ? activities
        .slice(0, limit)
        .map(
          (a) =>
            `<div class="activity-item"><span class="activity-icon">${icon(a.type)}</span><div><p>${esc(a.text)}</p><time datetime="${new Date(a.at).toISOString()}">${date(a.at)}</time></div></div>`,
        )
        .join("")
    : `<div class="quiet">${isLive() ? "No real lamp commands in this tab yet." : "All quiet for now.<br>Try a scene or adjust a light — your changes will appear here."}</div>`;
}
function roomsPage() {
  if (isLive())
    return `${heading("Your connected room.", "Bedroom · SkyShade only")}<section class="devices-grid" aria-label="Connected appliances">${deviceCard(device("skyshade_bedroom"))}</section><p class="hint">Other rooms and appliances are in Demo. Full SkyShade controls are on Live Home.</p><button class="btn secondary" data-nav="home">Open Live Home ${icon("arrow")}</button>`;
  return `${heading("Every room, together.", "The things that make your space feel like home.", addButton())}${
    room === "All rooms"
      ? `<div class="room-summary">${rooms()
          .map((r) => {
            const ds = state.devices
              .filter((d) => d.room === r)
              .map(visibleDevice);
            return `<button class="room-card" data-room="${esc(r)}"><span class="device-icon">${icon(roomIcon(r))}</span><div><h2>${esc(r)}</h2><small>${ds.length} appliances · ${ds.filter((d) => d.on).length} on</small></div>${icon("arrow", "arrow")}</button>`;
          })
          .join("")}</div>`
      : `${filters()}<div class="room-devices devices-grid">${state.devices
          .filter((d) => d.room === room)
          .map(deviceCard)
          .join("")}</div>`
  }`;
}
function detailPage() {
  const d = visibleDevice(device(selected));
  if (!d) {
    selected = null;
    return homePage();
  }
  return `<button class="back" data-action="back">${icon("back")} Back to ${view === "rooms" ? "rooms" : "home"}</button>${heading(d.name, `${d.room} · ${d.connection === "retrofit" ? "ESP32 retrofit concept" : "Smart device"} · Simulated`)}<div class="detail-layout"><section class="device-detail"><div class="device-top"><h2>${d.on ? "A little light, a little comfort." : "Resting for now."}</h2><button class="toggle" role="switch" aria-checked="${d.on}" data-toggle="${esc(d.id)}" aria-label="${esc(d.name)} in ${esc(d.room)} power"></button></div><div class="light-display" style="--light-color:${esc(d.color || "#b7c4a1")};--light-opacity:${d.on ? (d.brightness || 75) / 100 : 0}"><div class="glow"></div>${icon(d.kind, "big-bulb")}</div>${d.kind === "light" ? lightControls(d) : `<p class="quiet">${d.on ? "On" : "Off"} · This is a simulated ${esc(d.kind)}. The switch only changes the demo state.</p>`}${d.connection === "retrofit" ? '<div class="callout warm">Retrofit concept only. No ESP32, relay, mains wiring or actual appliance is connected to this prototype. A real installation needs a suitable, professionally assessed control interface.</div>' : ""}<div class="form-actions">${d.id === "skyshade_bedroom" ? '<button class="btn" data-nav="assistant">' + icon("spark") + " Ask Ukkei</button>" : ""}<button class="btn secondary" data-rename="${esc(d.id)}">Edit appliance</button></div></section><aside><section class="panel"><div class="panel-head"><h2>Make time for comfort</h2>${icon("clock")}</div><p class="quiet">Schedule a light change for later, in your browser’s local time.</p>${d.kind === "light" ? `<button class="btn secondary wide" style="margin-top:17px" data-schedule="${esc(d.id)}">${icon("plus")} Add schedule</button>${scheduleItems(d.id)}` : '<div class="callout">Schedules are available for lights in this prototype.</div>'}<p class="hint">Demo schedules run only while this app is open. Missed schedules run when you next open it. They do not control real hardware.</p></section>${d.id === "skyshade_bedroom" ? `<div class="callout">Tip: “Dim the bedroom at 10” creates a 22:00 demo schedule. Check it here or in the assistant.</div>` : ""}</aside></div>`;
}
function lightControls(d) {
  const pending = isRealLamp(d.id) ? livePending : null;
  const brightness = pending?.changes.brightness ?? d.brightness;
  const kelvin = pending?.changes.kelvin ?? d.kelvin;
  return `${pending ? '<p class="hint" role="status">Requested value shown · waiting for Home Assistant.</p>' : ""}<div class="control"><label for="brightness-${d.id}">Brightness <output>${brightness}%</output></label><input id="brightness-${d.id}" type="range" min="1" max="100" value="${brightness}" data-bright="${d.id}"><small><span>Soft</span><span>Bright</span></small></div><div class="control"><label for="temperature-${d.id}">Warm to cool <output>${kelvin} K</output></label><input id="temperature-${d.id}" class="temperature" type="range" min="2700" max="6500" step="100" value="${kelvin}" data-temp="${d.id}"><small><span>Warm · 2700 K</span><span>Cool · 6500 K</span></small></div><div class="warmth-presets" aria-label="White light presets">${[
    [2700, "Warm"],
    [4000, "Neutral"],
    [6500, "Daylight"],
  ]
    .map(
      ([k, label]) =>
        `<button class="btn secondary small" data-warmth="${d.id}|${k}" aria-pressed="${d.mode === "white" && Math.abs(d.kelvin - k) < 100}">${label} · ${k} K</button>`,
    )
    .join(
      "",
    )}</div><div class="control"><label>Colour <output>${d.mode === "white" ? "White light" : esc(d.color)}</output></label><div class="colour-row">${[
    ["#ff8c3b", "Warm orange"],
    ["#ffa940", "Amber"],
    ["#b99bff", "Lavender"],
    ["#60a5fa", "Blue"],
    ["#6ee7b7", "Mint"],
  ]
    .map(
      ([hex, label]) =>
        `<button class="swatch ${d.color.toLowerCase() === hex ? "selected" : ""}" style="--swatch:${hex}" data-color="${d.id}|${hex}" aria-label="${label}" title="${label}"></button>`,
    )
    .join(
      "",
    )}<label class="custom-colour"><input type="color" value="${esc(d.color)}" data-custom-color="${d.id}" aria-label="Custom colour for ${esc(d.name)}"><span>Colour picker</span></label></div></div>`;
}
function scheduleLabel(s) {
  return s.action === "dim"
    ? `Dim to ${s.brightness_pct}%`
    : s.action === "color"
      ? `Set colour ${s.color}`
      : s.action === "color_temp"
        ? `${s.kelvin} K white`
        : `Turn ${s.action}`;
}
function scheduleItems(id) {
  const list = state.schedules.filter((s) => !id || s.device_id === id);
  return list.length
    ? `<div class="schedule-list">${list.map((s) => `<div class="schedule-item"><div><b>${esc(s.time)} · ${esc(scheduleLabel(s))}</b><small>${esc(device(s.device_id)?.name || "Skyshade")} · ${new Date(s.dueAt).toLocaleDateString([], { day: "numeric", month: "short" })}</small><button data-run="${s.id}">Run now</button></div><button data-cancel="${s.id}" aria-label="Cancel ${esc(s.time)} schedule">Cancel</button></div>`).join("")}</div>`
    : '<p class="hint">No schedules yet. A little routine starts here.</p>';
}
function chatLampPreview(d) {
  const status = isLive()
    ? liveError
      ? "Last known"
      : livePending
        ? "Requested"
        : "Live"
    : "Simulated";
  return `<div class="chat-lamp-preview" aria-label="Current bedroom SkyShade state"><span class="chat-lamp-icon" style="--preview-color:${d.on ? esc(d.color) : "var(--border)"}">${icon("light")}</span><div><strong>Bedroom SkyShade</strong><small>${d.on ? "On" : "Off"} · ${d.brightness}% · ${d.mode === "white" ? d.kelvin + " K" : "Colour"}</small></div><span class="chat-lamp-status">${status}</span></div>`;
}
function chatPage() {
  if (isLive()) return liveChatPage();
  const d = device("skyshade_bedroom");
  return `${heading("A home that listens.", "Small requests. More comfortable moments.")}<div class="chat-layout"><section class="chat-shell" aria-label="Skyshade assistant"><div class="chat-header"><span class="device-icon">${icon("spark")}</span><div><strong>Ukkei assistant</strong><small>Bedroom Skyshade, desk lamp and cat · Built-in demo parser</small></div><button class="text-link" style="margin-left:auto" data-action="clear-chat">Clear chat</button></div><div class="messages" role="log" aria-label="Chat messages" aria-live="polite">${state.messages.length ? state.messages.map(messageMarkup).join("") : `<div class="message"><div class="bubble">Hello, make yourself at home.<br><br>I can turn your bedroom Skyshade on or off, change the brightness, warmth or colour, and set a schedule. What feels right?</div><small>Ukkei · Demo, not a connected LLM</small></div>`}${busy ? '<div class="message"><div class="bubble">Checking your request…</div></div>' : ""}${chatLampPreview(d)}</div><div class="prompts">${["Make it warm orange", "Set brightness to 65%", "I'm distracted", "Start a focus session"].map((p) => `<button data-prompt="${esc(p)}" ${busy ? "disabled" : ""}>${esc(p)}</button>`).join("")}</div><form class="chat-form" id="chat-form"><input name="message" placeholder="Ask about your bedroom light, desk or cat…" autocomplete="off" maxlength="1200" aria-label="Message to Ukkei" required ${busy ? "disabled" : ""}><button type="submit" aria-label="Send message" ${busy ? "disabled" : ""}>${icon("send")}</button></form><p class="chat-disclaimer">Only allowlisted light tools can run. No real devices or paid AI are connected.</p></section><aside class="chat-side"><section class="panel assistant-light"><h2>Your Skyshade, right now.</h2>${deviceCard(d)}<div class="light-display" style="min-height:110px;--light-color:${esc(d.color)};--light-opacity:${d.on ? d.brightness / 100 : 0}"><div class="glow"></div>${icon("light", "big-bulb")}</div><button class="btn secondary small wide" data-action="undo" ${!state.undo ? "disabled" : ""}>${icon("undo")} Undo last change</button></section><section class="panel" style="margin-top:18px"><div class="panel-head"><h2>Coming up</h2>${icon("clock")}</div>${scheduleItems("skyshade_bedroom")}<p class="hint">One-off schedules · ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}<br>Runs while open; catches up on reopening.</p></section></aside></div>`;
}
function liveChatPage() {
  const d = visibleDevice(device("skyshade_bedroom"));
  return `${heading("A home that listens.", "Your real bedroom SkyShade, connected through Home Assistant.")}
    <div class="chat-layout"><section class="chat-shell" aria-label="Skyshade assistant">
    <div class="chat-header"><span class="device-icon">${icon("spark")}</span><div><strong>Ukkei assistant</strong><small>Real SkyShade, desk lamp and cat · Built-in parser</small></div><button class="text-link" style="margin-left:auto" data-action="clear-chat">Clear chat</button></div>
    <div class="messages" role="log" aria-label="Chat messages" aria-live="polite">${liveMessages.length ? liveMessages.map(messageMarkup).join("") : '<div class="message"><div class="bubble">Your bedroom SkyShade is connected. Ask me to turn it on or off, or change its brightness, warmth or colour.</div><small>Ukkei · Live SkyShade</small></div>'}${busy ? '<div class="message"><div class="bubble">Checking your real lamp…</div></div>' : ""}${chatLampPreview(d)}</div>
    <div class="prompts">${["Set brightness to 40%", "Turn on the bedroom light", "I'm distracted", "Start a focus session"].map((p) => `<button data-prompt="${esc(p)}" ${busy || liveError ? "disabled" : ""}>${esc(p)}</button>`).join("")}</div>
    <form class="chat-form" id="chat-form"><input name="message" placeholder="Ask about your bedroom light, desk or cat…" autocomplete="off" maxlength="1200" aria-label="Message to Ukkei" required ${busy || liveError ? "disabled" : ""}><button type="submit" aria-label="Send message" ${busy || liveError ? "disabled" : ""}>${icon("send")}</button></form>
    <p class="chat-disclaimer">Only the approved bedroom SkyShade and the five desk lamp buttons can change. For a sleep timer, use Live Home. Other schedules and Undo stay in Demo.</p></section>
    <aside class="chat-side"><section class="panel assistant-light"><h2>Your real SkyShade, right now.</h2>${deviceCard(d)}${lightControls(d)}<p class="hint">State from Home Assistant. Live activity stays in this tab.</p></section></aside></div>`;
}
function messageMarkup(m) {
  if (m.live)
    return `<div class="message ${m.role === "user" ? "user" : ""}"><div class="bubble">${esc(m.content)}</div><small>${m.role === "user" ? "You" : "Ukkei · Live"} · ${time(m.at)}</small></div>`;
  return `<div class="message ${m.role === "user" ? "user" : ""}"><div class="bubble">${esc(m.content)}</div><small>${m.role === "user" ? "You" : "Ukkei · Demo"} · ${time(m.at)}</small>${m.traces?.length ? `<details class="trace"><summary>${m.traces.some((t) => !t.validation.ok) ? "Blocked · Outside allowed controls" : "Validated · " + m.traces.length + " light tool" + (m.traces.length === 1 ? "" : "s")}</summary><pre>${esc(JSON.stringify(m.traces, null, 2))}</pre></details>` : ""}</div>`;
}
// Desk cat page (hackathon, 5 Dec 2026): the real desk lamp and the pet cat.
const DESK_BUTTONS = [
  ["red", "Red focus"],
  ["white", "White focus"],
  ["dim", "Dim"],
  ["bright", "Brighten"],
  ["power", "On / off"],
];
function deskPage() {
  const catUrl = `${catBase()}/`;
  return `${heading("Your desk, looked after.", "A real lamp and a cat who notices when you drift.")}<div class="chat-layout"><section class="chat-shell" aria-label="Desk lamp"><div class="chat-header"><span class="device-icon">${icon("spark")}</span><div><strong>Desk lamp</strong><small>Real lamp · ESP32 infrared · Not simulated</small></div></div><div class="messages" role="log" aria-live="polite" id="desk-log"><div class="message"><div class="bubble">Try “red focus”, “white light”, “dim it” or “brighter”. I press the real lamp.</div><small>Ukkei</small></div></div><div class="prompts">${DESK_BUTTONS.map(([a, l]) => `<button data-desk="${a}">${l}</button>`).join("")}</div><form class="chat-form" id="desk-form"><input name="message" placeholder="Ask about your desk lamp…" autocomplete="off" maxlength="300" aria-label="Message to Ukkei about the desk lamp" required><button type="submit" aria-label="Send message">${icon("send")}</button></form><p class="chat-disclaimer">Only five lamp buttons can run: red, white, dim, bright, on/off.</p></section><aside class="chat-side"><section class="panel" id="focus-panel"><h2>Focus session</h2><p class="quiet">Loading…</p></section><section class="panel"><h2>Your desk cat</h2>${onCatComputer() ? `<iframe src="${catUrl}" title="Desk cat" style="width:100%;height:560px;border:0;border-radius:18px;background:#241812" allow="autoplay"></iframe><p class="hint">Needs the cat server running on this computer.</p>` : `<p class="quiet">The cat lives on the desk it watches.</p><a class="btn" href="${catUrl}" target="_blank" rel="noopener">Open the desk cat ↗</a>`}</section></aside></div>`;
}
// Focus session panel: start or stop from here, watch the score from the cat's camera.
const fmtMin = (ms) => { const s = Math.round(ms / 1000); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
// On the Mac the cat is at this host. On the real ukkei.uk the cat is on the viewer's own computer, so link to localhost there.
const onCatComputer = () => /^(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.)/.test(location.hostname);
const catBase = () => (onCatComputer() ? `${location.protocol}//${location.hostname}:3000` : "http://localhost:3000");
function focusPanelHtml(f) {
  const watchUrl = `${catBase()}/watch`;
  if (!f.online)
    return `<h2>Focus session</h2><p class="quiet">The cat server is not running on this computer.</p>`;
  const status = !f.active ? "No session running." : !f.watching ? "Waiting for the focus watcher. Open it and press Start." : f.status === "focused" ? "You are focused." : f.status === "lost" ? "You lost focus. The cat is angry." : "Drifting…";
  const stats = f.active
    ? `<div class="prompts" style="margin:10px 0"><span><b>${fmtMin(f.elapsedMs)}</b> time</span><span><b>${f.focusedPct}%</b> focused</span><span><b>${f.distractions}</b> distractions</span></div>`
    : "";
  const events = (f.events || []).length ? `<ul class="quiet" style="padding-left:18px;margin:8px 0">${f.events.map((e) => `<li>${esc(e.text)}</li>`).join("")}</ul>` : "";
  const hist = (f.history || []).length ? `<h3 style="margin-top:12px">Earlier today</h3><ul class="quiet" style="padding-left:18px">${f.history.map((h) => `<li>${h.minutes} min, ${h.focusedPct}% focused, ${h.distractions} distractions</li>`).join("")}</ul>` : "";
  return `<h2>Focus session</h2><p class="quiet">${status}</p>${stats}${events}<div class="form-actions"><button class="btn" data-focus="${f.active ? "stop" : "start"}" ${f.watching ? 'data-watching="1"' : ""}>${f.active ? "End session" : "Start focus session"}</button><a class="text-link" href="${watchUrl}" target="_blank" rel="noopener">Open the focus watcher ↗</a></div>${hist}`;
}
let focusTimer = null;
function pollFocus() {
  clearInterval(focusTimer);
  const panel = document.querySelector("#focus-panel");
  if (!panel) return;
  const tick = async () => {
    const el = document.querySelector("#focus-panel");
    if (!el) return clearInterval(focusTimer);
    try {
      const f = await (await fetch("/api/desk/focus")).json();
      el.innerHTML = focusPanelHtml(f);
    } catch {
      el.innerHTML = `<h2>Focus session</h2><p class="quiet">Ukkei could not reach its server.</p>`;
    }
  };
  tick();
  focusTimer = setInterval(tick, 2000);
  panel.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-focus]");
    if (!b) return;
    b.disabled = true;
    // Starting a session also opens the camera watcher, unless it is already running.
    if (b.dataset.focus === "start" && !b.dataset.watching) window.open(`${catBase()}/watch`, "catwatch");
    await fetch("/api/desk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ focus: b.dataset.focus }) }).catch(() => {});
    tick();
  });
}
async function deskSend(payload) {
  const log = document.querySelector("#desk-log");
  const add = (cls, text) => {
    if (!log) return;
    const div = document.createElement("div");
    div.className = "message" + (cls ? " " + cls : "");
    div.innerHTML = `<div class="bubble"></div>`;
    div.querySelector(".bubble").textContent = text;
    log.appendChild(div);
    log.scrollTo({ top: 99999 });
  };
  if (payload.message) add("user", payload.message);
  try {
    const res = await fetch("/api/desk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (log) add("", data.reply || "Something went wrong.");
    else toast(data.reply || "Something went wrong.");
  } catch {
    if (log) add("", "Ukkei could not reach its server.");
    else toast("Ukkei could not reach its server.");
  }
}

function activityPage() {
  if (isLive())
    return `${heading("Live lamp activity.", "Real SkyShade activity in this tab. Demo history is separate.")}<section class="panel">${activityItems()}</section>`;
  return `${heading("The little things, logged.", "Every change to your demo home, in one place.")}<div class="activity-page"><section class="panel" style="background:var(--surface)">${activityItems()}</section><div class="form-actions"><button class="btn secondary" data-action="undo" ${!state.undo ? "disabled" : ""}>${icon("undo")} Undo last change</button></div><div class="section-head"><h2>Your schedules</h2></div><section class="panel">${scheduleItems()}<p class="hint">One-off demo schedules in ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}. Keep this app open to run on time.</p></section></div>`;
}
function settingsPage() {
  return `${heading("Make yourself at home.", "Your home, your preferences.")}<div class="settings-grid"><section class="panel"><h2>Your space</h2><form id="home-form"><label class="field">Home name<input name="home" maxlength="40" value="${esc(state.home)}" required></label><p class="hint">This demo is stored in this browser only. No account is needed.</p><button class="btn" style="margin-top:20px">Save preferences</button></form></section><section class="panel"><h2>Connections</h2><div class="settings-row"><span>Device backend</span><b>Simulated devices</b></div><div class="settings-row"><span>Home Assistant</span><b>Not connected</b></div><div class="settings-row"><span>Assistant</span><b>Built-in demo parser</b></div><div class="callout">Live mode is intentionally unavailable in this prototype. Your lamp, Home Assistant and Tailscale network are never contacted.</div><button class="btn secondary" data-action="live">About live mode ${icon("arrow")}</button></section><section class="panel"><h2>A fresh start</h2><p>Reset the demo home to its original appliances. This clears your added appliances and cameras, camera controls and events, chat, activity and schedules in this browser.</p><button class="btn secondary" data-action="reset">Reset demo home</button></section><section class="panel"><h2>Independent by design.</h2><p>This prototype runs without Lovable, Supabase or a paid AI key. The SkyShade assistant uses built-in light commands, checked against an allowlist before any change.</p><div class="settings-row"><span>Version</span><b>Ukkei independent prototype</b></div><div class="settings-row"><span>Install on your phone</span><b>Share → Add to Home Screen</b></div><p class="hint" style="margin-top:12px">Requires a connection. No offline or production-home support is implied.</p></section></div>`;
}
function paintSlider(el) {
  const suffix = el.dataset.bright ? "%" : " K";
  el.parentElement.querySelector("output").value = el.value + suffix;
  el.style.setProperty(
    "--range-progress",
    `${(100 * (el.value - el.min)) / (el.max - el.min)}%`,
  );
}
function syncRequestedSliders() {
  document
    .querySelectorAll(
      '[data-bright="skyshade_bedroom"],[data-temp="skyshade_bedroom"]',
    )
    .forEach((el) => {
      const value =
        livePending?.changes[el.dataset.bright ? "brightness" : "kelvin"];
      if (value !== undefined && activeSlider?.el !== el) {
        el.value = value;
        paintSlider(el);
      }
    });
}
function bindSlider(el, changes, description, suffix) {
  let committed = el.value;
  const paint = () => paintSlider(el);
  const commit = () => {
    if (el.value === committed) return;
    committed = el.value;
    changeLight(
      el.dataset.bright || el.dataset.temp,
      changes(Number(el.value)),
      description(el.value),
    );
  };
  el.addEventListener("pointerdown", (e) => {
    activeSlider = { el, id: e.pointerId, commit, mode: connectionMode };
  });
  el.addEventListener("input", paint);
  // Some touch browsers emit change during the gesture. Never rebuild its DOM
  // or submit a lamp command until that pointer has actually been released.
  el.addEventListener("change", () => {
    if (activeSlider?.el !== el) commit();
  });
  paint();
}
function finishSlider(event, cancelled = false) {
  const drag = activeSlider;
  if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.id))
    return;
  activeSlider = null;
  if (!cancelled && drag.el.isConnected && drag.mode === connectionMode)
    drag.commit();
  if (deferredRender || cancelled) render();
}
window.addEventListener("pointerup", (event) => finishSlider(event));
window.addEventListener("pointercancel", (event) => finishSlider(event, true));
window.addEventListener("blur", (event) => finishSlider(event, true));
function bind() {
  document.querySelectorAll("[data-warmth]").forEach((el) =>
    el.addEventListener("click", () => {
      const [id, kelvin] = el.dataset.warmth.split("|");
      changeLight(
        id,
        {
          kelvin: Number(kelvin),
          mode: "white",
          color: kelvinColor(Number(kelvin)),
          on: true,
        },
        `Warmth set to ${kelvin} K`,
      );
    }),
  );
  document
    .querySelectorAll("[data-lamp-preset]")
    .forEach((el) =>
      el.addEventListener("click", () =>
        liveControl("preset", { preset: el.dataset.lampPreset }),
      ),
    );
  document.querySelectorAll("[data-timer-minutes]").forEach((el) =>
    el.addEventListener("click", () =>
      controlSleepTimer({
        action: "start",
        minutes: Number(el.dataset.timerMinutes),
      }),
    ),
  );
  document
    .querySelectorAll("[data-timer-cancel]")
    .forEach((el) =>
      el.addEventListener("click", () =>
        controlSleepTimer({ action: "cancel" }),
      ),
    );
  // Preserve one mock transaction while an assistant request is in flight.
  if (busy)
    document
      .querySelectorAll(
        '[data-warmth],[data-lamp-preset],[data-timer-minutes],[data-timer-cancel],[data-toggle],[data-bright],[data-temp],[data-color],[data-custom-color],[data-scene],[data-schedule],[data-run],[data-cancel],[data-rename],[data-action="undo"],[data-action="reset"],[data-action="clear-chat"],[data-action="add"],[data-action="live"],[data-action="demo"],[data-action="signout"]',
      )
      .forEach(
        (el) =>
          (el.disabled = !(
            liveSliderActive &&
            isLive() &&
            (el.dataset.bright === "skyshade_bedroom" ||
              el.dataset.temp === "skyshade_bedroom")
          )),
      );
  document.querySelectorAll("[data-nav]").forEach((el) =>
    el.addEventListener("click", (e) => {
      e.preventDefault();
      nav(el.dataset.nav);
    }),
  );
  document.querySelectorAll("[data-room]").forEach((el) =>
    el.addEventListener("click", () => {
      room = el.dataset.room;
      render();
    }),
  );
  document.querySelectorAll("[data-open]").forEach((el) =>
    el.addEventListener("click", () => {
      selected = el.dataset.open;
      render();
      window.scrollTo({ top: 0 });
    }),
  );
  document.querySelectorAll("[data-toggle]").forEach((el) =>
    el.addEventListener("click", () => {
      if (busy) return toast("Let the current request finish first.");
      const d = device(el.dataset.toggle);
      if (isRealLamp(d.id))
        return liveControl(
          visibleDevice(d).on ? "light_turn_off" : "light_turn_on",
          {},
        );
      snapshot();
      d.on = !d.on;
      log(`${d.name} (${d.room}) turned ${d.on ? "on" : "off"}`);
      save();
      render();
    }),
  );
  document.querySelectorAll("[data-bright]").forEach((el) => {
    bindSlider(
      el,
      (value) => ({ brightness: value, on: true }),
      (value) => `Brightness set to ${value}%`,
      "%",
    );
  });
  document.querySelectorAll("[data-temp]").forEach((el) => {
    bindSlider(
      el,
      (value) => ({
        kelvin: value,
        mode: "white",
        color: kelvinColor(value),
        on: true,
      }),
      (value) => `Warmth set to ${value} K`,
      " K",
    );
  });
  document.querySelectorAll("[data-color]").forEach((el) =>
    el.addEventListener("click", () => {
      const [id, color] = el.dataset.color.split("|");
      changeLight(
        id,
        { color, mode: "color", on: true },
        `Colour set to ${color}`,
      );
    }),
  );
  document
    .querySelectorAll("[data-custom-color]")
    .forEach((el) =>
      el.addEventListener("change", () =>
        changeLight(
          el.dataset.customColor,
          { color: el.value, mode: "color", on: true },
          `Colour set to ${el.value}`,
        ),
      ),
    );
  document
    .querySelectorAll("[data-scene]")
    .forEach((el) =>
      el.addEventListener("click", () => runScene(el.dataset.scene)),
    );
  document
    .querySelectorAll("[data-schedule]")
    .forEach((el) =>
      el.addEventListener("click", () => scheduleModal(el.dataset.schedule)),
    );
  document
    .querySelectorAll("[data-run]")
    .forEach((el) =>
      el.addEventListener("click", () => runSchedule(el.dataset.run)),
    );
  document.querySelectorAll("[data-cancel]").forEach((el) =>
    el.addEventListener("click", () => {
      snapshot();
      state.schedules = state.schedules.filter(
        (s) => s.id !== el.dataset.cancel,
      );
      log("Cancelled a demo light schedule", "clock");
      save();
      render();
      toast("Schedule cancelled");
    }),
  );
  document
    .querySelectorAll("[data-rename]")
    .forEach((el) =>
      el.addEventListener("click", () => editModal(el.dataset.rename)),
    );
  document
    .querySelectorAll("[data-prompt]")
    .forEach((el) =>
      el.addEventListener("click", () => sendChat(el.dataset.prompt)),
    );
  document.querySelectorAll("[data-action]").forEach((el) =>
    el.addEventListener("click", () =>
      ({
        add: addModal,
        live: selectLive,
        demo: enterDemo,
        signout: signOut,
        back: () => {
          selected = null;
          render();
        },
        undo,
        reset: resetModal,
        "clear-chat": () => {
          if (isLive()) liveMessages = [];
          else {
            state.messages = [];
            save();
          }
          render();
        },
      })[el.dataset.action]?.(),
    ),
  );
  pollFocus();
  document.querySelectorAll("[data-desk]").forEach((el) =>
    el.addEventListener("click", () => deskSend({ action: el.dataset.desk })),
  );
  document.querySelector("#desk-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = e.target.elements.message;
    const message = input.value.trim();
    input.value = "";
    if (message) deskSend({ message });
  });
  document.querySelector("#chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    sendChat(new FormData(e.target).get("message"));
  });
  if (isLive()) {
    const input = document.querySelector('#chat-form input[name="message"]');
    if (input) {
      input.value = liveDraft;
      input.addEventListener("input", () => {
        liveDraft = input.value;
      });
    }
  }
  document.querySelector("#home-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    state.home = new FormData(e.target).get("home").trim() || "My home";
    save();
    render();
    toast("Your preferences are saved");
  });
}
function changeLight(id, changes, description) {
  if (isRealLamp(id)) {
    if (changes.brightness !== undefined)
      return liveControl("light_set_brightness", {
        brightness_pct: changes.brightness,
      });
    if (changes.mode === "white")
      return liveControl("light_set_color_temp", { kelvin: changes.kelvin });
    if (changes.color)
      return liveControl("light_set_color", { color: changes.color });
    return;
  }
  if (busy) return toast("Let the current request finish first.");
  snapshot();
  const d = device(id);
  Object.assign(d, changes);
  log(`${d.name} (${d.room}): ${description}`, "light");
  save();
  render();
}
function kelvinColor(k) {
  const t = (k - 2700) / 3800;
  return (
    "#" +
    [
      Math.round(255 - t * 27),
      Math.round(206 + Math.min(t * 2, 1) * 34),
      Math.round(150 + t * 105),
    ]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  );
}
function runScene(id) {
  if (isLive())
    return toast(
      "Scenes are demo-only. Use a single lamp command in Live mode.",
    );
  if (busy) return toast("Let the current request finish first.");
  snapshot();
  for (const d of state.devices) {
    if (d.kind === "light") {
      d.on = id !== "goodnight";
      d.brightness = id === "movie" ? 20 : 75;
      d.kelvin = id === "movie" ? 2700 : 4000;
      d.mode = "white";
      d.color = kelvinColor(d.kelvin);
    }
    if (["fan", "heater", "kettle"].includes(d.kind) && id === "goodnight")
      d.on = false;
  }
  const n = {
    goodnight: "Goodnight",
    movie: "Movie night",
    morning: "Morning",
  }[id];
  log(`${n} scene applied to the demo home`, "spark");
  save();
  render();
  toast(
    `${n} · ${id === "goodnight" ? "Lights off. Essential appliances left alone." : "Your lighting is ready."}`,
  );
}
function showModal(title, content, onReady) {
  modal.innerHTML = `<div class="modal-title"><h2>${title}</h2><button class="close" aria-label="Close dialog">×</button></div>${content}`;
  modal.querySelector(".close").onclick = () => modal.close();
  modal.showModal();
  onReady?.();
}
async function selectLive({ startup = false } = {}) {
  if (IOS_DEMO || busy || isLive() || (startup && SHOWCASE)) return;
  if (BROWSER_LIVE && !browserLive.settings().configured) {
    selected = null;
    view = "settings";
    location.hash = "settings";
    render();
    toast(
      "Add your Home Assistant connection below. Demo stays available without it.",
    );
    return;
  }
  busy = true;
  let connected;
  try {
    const health = await liveFetch("/api/health");
    const protectedLive = health.liveEnabled === true && health.authRequired === true;
    if (!SHOWCASE && protectedLive && health.authenticated === true)
      connected = await connectLive();
    else if (!startup)
      showLiveDialog(SHOWCASE && health.liveEnabled, protectedLive);
  } catch (error) {
    if (!startup) {
      if (error.status === 401 && !SHOWCASE) showLiveDialog(false, true);
      else toast(error.message);
    }
  } finally {
    busy = false;
    if (connected && !startup) nav("home");
    else if (connected || app.querySelector(".mode-switch button:disabled")) render();
  }
}
function showLiveDialog(browserReady, signIn) {
  const ready = browserReady || signIn;
  showModal(
    signIn ? "Sign in to Live" : browserReady ? "Connect your bedroom SkyShade?" : "Live is not configured yet.",
    ready
      ? `<p>Live controls your real bedroom SkyShade. Other appliances stay simulated.${signIn ? " If configured, your Jooan camera is view-only." : ""}</p><form id="live-connect-form"><p id="live-connect-error" class="callout" role="alert" style="margin-top:12px"></p>${signIn ? '<label class="field" style="margin-top:18px">Home password<input type="password" name="password" autocomplete="current-password" minlength="12" maxlength="512" required autofocus></label><p class="hint">Only the home owner can unlock Live. Sign out in Settings when using a shared device.</p>' : "<p>Reloading this tab returns to Demo.</p>"}<div class="form-actions"><button type="button" class="btn secondary" id="stay-demo">Stay in Demo</button><button class="btn" id="connect-live">${signIn ? "Sign in & connect" : "Connect SkyShade"}</button></div></form>`
      : '<p>The server has no live lamp connection. Every control remains simulated.</p><div class="form-actions"><button type="button" class="btn" id="stay-demo">Stay in Demo</button></div>',
    () => {
      modal.querySelector("#stay-demo").onclick = () => modal.close();
      modal.querySelector("#live-connect-form")?.addEventListener("submit", submitLive);
    },
  );
}
function addModal() {
  showModal(
    "Bring it all together.",
    `<p>How would this appliance connect? We’ll add a simulated appliance so you can try the flow.</p><button class="choice" id="add-smart"><strong class="inline-icon">${icon("plug")} Smart appliance</strong><small>A Wi-Fi or Zigbee device through a local hub. Simulated here; no pairing or network scan.</small></button><button class="choice" id="add-retrofit"><strong class="inline-icon">${icon("plus")} No Wi-Fi: ESP32 retrofit</strong><small>Explore the concept of bringing a non-smart appliance into Ukkei. No physical retrofit is performed.</small></button>`,
    () => {
      document.querySelector("#add-smart").onclick = () =>
        applianceForm("smart");
      document.querySelector("#add-retrofit").onclick = () =>
        applianceForm("retrofit");
    },
  );
}
function applianceForm(connection) {
  modal.close();
  showModal(
    connection === "smart"
      ? "A new part of your home."
      : "A second life for an appliance.",
    `<form id="appliance-form"><p>${connection === "retrofit" ? "Concept only: a qualified installer would need to assess suitable control hardware. This demo only adds a virtual appliance." : "No hardware needed. Create a virtual appliance to see how it fits in your home."}</p><label class="field">Appliance name<input name="name" maxlength="40" placeholder="e.g. Reading light" required autofocus></label><label class="field">Room<select name="room">${rooms()
      .map((r) => `<option>${esc(r)}</option>`)
      .join(
        "",
      )}</select></label><label class="field">Appliance type<select name="kind">${(connection ===
    "smart"
      ? [
          ["light", "Light"],
          ["plug", "Smart plug"],
          ["fan", "Fan"],
        ]
      : [
          ["fan", "Fan"],
          ["kettle", "Kettle"],
          ["heater", "Heater"],
          ["washer", "Washing machine"],
          ["plug", "Other appliance"],
        ]
    )
      .map(([v, n]) => `<option value="${v}">${n}</option>`)
      .join(
        "",
      )}</select></label><div class="form-actions"><button type="button" class="btn secondary" id="add-cancel">Cancel</button><button class="btn">Add demo appliance</button></div></form>`,
    () => {
      document.querySelector("#add-cancel").onclick = () => modal.close();
      document.querySelector("#appliance-form").onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(e.target),
          name = f.get("name").trim();
        if (!name) return;
        const d = {
          id: uid(),
          name,
          room: f.get("room"),
          kind: f.get("kind"),
          on: false,
          connection,
          brightness: 75,
          kelvin: 4000,
          color: "#fff4e4",
          mode: "white",
        };
        snapshot();
        state.devices.push(d);
        log(
          `Added ${name} to ${d.room} (${connection === "retrofit" ? "retrofit concept" : "demo smart device"})`,
          "plus",
        );
        save();
        modal.close();
        render();
        toast(`${name} added to your demo home`);
      };
    },
  );
}
function editModal(id) {
  const d = device(id);
  showModal(
    "A name that feels right.",
    `<form id="edit-form"><label class="field">Appliance name<input name="name" value="${esc(d.name)}" maxlength="40" required></label><label class="field">Room<select name="room">${rooms()
      .map(
        (r) => `<option ${r === d.room ? "selected" : ""}>${esc(r)}</option>`,
      )
      .join(
        "",
      )}</select></label><p class="hint">The assistant remains scoped to the original bedroom Skyshade, even if renamed.</p><div class="form-actions"><button class="btn">Save appliance</button></div></form>`,
    () =>
      (document.querySelector("#edit-form").onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(e.target),
          name = f.get("name").trim();
        if (!name) return;
        snapshot();
        d.name = name;
        d.room = f.get("room");
        log(`Updated ${d.name} (${d.room})`, "settings");
        save();
        modal.close();
        render();
        toast("Appliance updated");
      }),
  );
}
function addSchedule(args) {
  state.schedules.push({
    ...args,
    id: uid(),
    dueAt: scheduleDueAt(args.time, args.day),
  });
}
function scheduleModal(id) {
  if (isLive())
    return toast("Schedules are demo-only. No real schedule will be created.");
  showModal(
    "A little routine.",
    `<form id="schedule-form"><p>One-off light schedule in ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}. Keep the app open to run on time.</p><label class="field">At what time?<input name="time" type="time" required value="22:00"></label><label class="field">What should happen?<select name="action"><option value="off">Turn off</option><option value="on">Turn on</option><option value="dim">Dim to a brightness</option></select></label><label class="field">Brightness for “Dim” (1–100%)<input name="brightness" type="number" min="1" max="100" value="25" required></label><div class="form-actions"><button class="btn">Save demo schedule</button></div></form>`,
    () =>
      (document.querySelector("#schedule-form").onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        snapshot();
        addSchedule({
          device_id: id,
          time: f.get("time"),
          action: f.get("action"),
          brightness_pct: Number(f.get("brightness")),
        });
        log(
          `${device(id).name}: scheduled ${f.get("action")} at ${f.get("time")}`,
          "clock",
        );
        save();
        modal.close();
        render();
        toast("Demo schedule saved");
      }),
  );
}
function runSchedule(id, automatic = false) {
  if (isLive()) return;
  if (busy) return;
  const s = state.schedules.find((s) => s.id === id),
    d = s && device(s.device_id);
  if (!d) return;
  snapshot();
  if (s.action === "on") d.on = true;
  if (s.action === "off") d.on = false;
  if (s.action === "dim") {
    d.on = true;
    d.brightness = s.brightness_pct;
  }
  if (s.action === "color") {
    d.on = true;
    d.mode = "color";
    d.color = s.hex || s.color;
  }
  if (s.action === "color_temp") {
    d.on = true;
    d.mode = "white";
    d.kelvin = s.kelvin;
    d.color = s.hex || kelvinColor(s.kelvin);
  }
  state.schedules = state.schedules.filter((s) => s.id !== id);
  log(
    `${d.name} (${d.room}): ${scheduleLabel(s)} · ${automatic ? "schedule ran" : "run now"}`,
    "clock",
  );
  save();
  render();
  if (!automatic) toast("Demo schedule applied");
}
function resetModal() {
  showModal(
    "Start fresh?",
    `<p>This clears your demo appliances and cameras, camera controls and events, chat, schedules and activity in this browser. Your real home is never affected.</p><div class="form-actions"><button class="btn secondary" id="reset-cancel">Keep my home</button><button class="btn danger" id="reset-confirm">Reset demo home</button></div>`,
    () => {
      document.querySelector("#reset-cancel").onclick = () => modal.close();
      document.querySelector("#reset-confirm").onclick = () => {
        state = defaultState();
        try {
          localStorage.removeItem("ukkei-cameras-demo-v1");
        } catch {}
        save();
        modal.close();
        nav("home");
        toast("A fresh start. Welcome home.");
      };
    },
  );
}
function applyTool(v) {
  const a = v.args,
    d = device(a.device_id);
  if (!d) return "";
  switch (v.tool) {
    case "light_turn_on":
      d.on = true;
      return "Turned your bedroom Skyshade on.";
    case "light_turn_off":
      d.on = false;
      return "Turned your bedroom Skyshade off.";
    case "light_set_brightness":
      d.on = true;
      d.brightness = a.brightness_pct;
      return `Set your bedroom Skyshade to ${a.brightness_pct}%.`;
    case "light_set_color_temp":
      d.on = true;
      d.mode = "white";
      d.kelvin = a.kelvin;
      d.color = a.hex;
      return `Set the white light to ${a.kelvin} K.`;
    case "light_set_color":
      d.on = true;
      d.mode = a.mode || "color";
      d.color = a.hex;
      if (a.kelvin) d.kelvin = a.kelvin;
      return `Made it ${a.color.toLowerCase()}.`;
    case "light_schedule":
      addSchedule(a);
      return `Scheduled ${scheduleLabel(a).toLowerCase()} at ${a.time} (${a.day ? "tomorrow, " : ""}your local time). This is a one-off demo schedule; keep the app open to run on time.`;
    case "light_cancel_schedule": {
      const before = state.schedules.length;
      state.schedules = state.schedules.filter(
        (s) => !matchesScheduleCancellation(s, a),
      );
      return `Cancelled ${before - state.schedules.length} schedule(s).`;
    }
  }
  return "";
}
// One chat for the whole home: desk and cat requests go to the desk route, light requests to the SkyShade assistant.
const DESK_WORDS = /\b(desk|lamp|cat|kitty|focus|focusing|focused|distract\w*|session|studying|study|revis\w*|homework|procrastinat\w*|tell me off|scold|watch me|i'?m done|i am done)\b|tiktok|youtube|instagram|scroll/i;
const isDeskIntent = (m) => DESK_WORDS.test(m) && !/\b(bedroom|skyshade|sky shade)\b/i.test(m);
async function sendDeskChat(message) {
  const add = (role, content) => {
    const m = { role, content, at: Date.now() };
    if (isLive()) liveMessages.push({ ...m, live: true });
    else { state.messages.push(m); state.messages = state.messages.slice(-80); save(); }
  };
  add("user", message);
  busy = true;
  render();
  let reply;
  try {
    const res = await fetch("/api/desk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }), signal: AbortSignal.timeout(25000) });
    reply = (await res.json()).reply || "Something went wrong with the desk.";
  } catch {
    reply = "I could not reach the desk. Is the cat server running?";
  }
  add("assistant", reply);
  busy = false;
  render();
}
async function sendChat(message) {
  if (busy || !String(message).trim()) return;
  if (isDeskIntent(String(message))) return sendDeskChat(String(message).trim());
  if (isLive()) return sendLiveChat(String(message).trim());
  message = String(message).trim();
  if (/^undo[.!]?$/i.test(message)) {
    undo();
    return;
  }
  const prior = state.messages
    .slice(-8)
    .map(({ role, content }) => ({ role, content }));
  state.messages.push({ role: "user", content: message, at: Date.now() });
  state.messages = state.messages.slice(-80);
  busy = true;
  save();
  let baseline;
  try {
    baseline = localStorage.getItem(KEY);
  } catch {}
  render();
  try {
    const d = device("skyshade_bedroom");
    const payload = {
      message,
      history: prior,
      light: {
        on: d.on,
        brightness_pct: d.brightness,
        kelvin: d.kelvin,
        mode: d.mode,
        color_hex: d.color,
        color_label: d.color,
      },
      schedules: state.schedules.filter((s) => s.device_id === d.id),
      localNow: new Date().toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    let result;
    if (SHOWCASE) result = demoPlanner.planRequest(payload);
    else {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      });
      result = await res.json();
      if (!res.ok)
        throw new Error(result.error || "Could not check this request.");
    }
    const accepted = result.ok
      ? result.toolResults.filter((t) => t.validation.ok)
      : [];
    let lines = [];
    if (accepted.length) {
      snapshot();
      for (const t of accepted) lines.push(applyTool(t.validation));
      log(lines.join(" "), "spark");
    } else if (result.refused) {
      log("Assistant refused a request outside Skyshade controls", "shield");
    }
    const blocked = result.toolResults.find((t) => !t.validation.ok);
    let content = accepted.length
      ? lines.join(" ")
      : blocked
        ? result.reply || `I couldn’t apply that: ${blocked.validation.reason}`
        : result.reply;
    state.messages.push({
      role: "assistant",
      content:
        content ||
        "Try a brightness, colour or on/off command for your bedroom Skyshade.",
      traces: result.toolResults,
      at: Date.now(),
    });
  } catch (e) {
    state.messages.push({
      role: "assistant",
      content:
        "I couldn’t reach the demo validator. Nothing was changed. Please try again.",
      at: Date.now(),
    });
  } finally {
    busy = false;
    let saved;
    try {
      saved = localStorage.getItem(KEY);
    } catch {}
    const settled = settleChatState(baseline, state, saved);
    state = settled.state;
    if (settled.conflict)
      toast(
        "Your home changed in another tab. That request was not applied; please retry.",
      );
    else save();
    render();
    if (view === "assistant") document.querySelector("[name=message]")?.focus();
  }
}
window.addEventListener("hashchange", () => {
  const next = location.hash.slice(1);
  if (
    ["home", "rooms", "cameras", "assistant", "desk", "activity", "settings"].includes(
      next,
    ) &&
    view !== next
  ) {
    view = next;
    selected = null;
    room = "All rooms";
    render();
  }
});
window.addEventListener("storage", (e) => {
  // Live requests change only in-memory live state, so demo saves from other
  // tabs can be accepted even while a real lamp request is in flight.
  if (e.key === KEY && e.newValue && (!busy || isLive())) {
    try {
      const next = JSON.parse(e.newValue);
      if (next.version === 1 && Array.isArray(next.devices)) {
        state = next;
        // Demo dialogs may hold device objects from the replaced snapshot.
        // Never let an old edit report a save against an orphaned object.
        if (
          !isLive() &&
          modal.open &&
          !modal.querySelector("#live-connect-form")
        ) {
          modal.close();
          modal.replaceChildren();
          toast("Demo home changed in another tab. Please reopen this dialog.");
        }
        if (!busy) render();
      }
    } catch {}
  }
});
const initial = location.hash.slice(1);
if (
  ["home", "rooms", "cameras", "assistant", "desk", "activity", "settings"].includes(
    initial,
  )
)
  view = initial;
render();
setInterval(() => {
  if (!busy && !isLive())
    for (const s of overdueSchedules(state.schedules, Date.now()))
      runSchedule(s.id, true);
}, 1000);
if (!IOS_DEMO) {
  setInterval(refreshLive, 5000);
  await selectLive({ startup: true });
}
