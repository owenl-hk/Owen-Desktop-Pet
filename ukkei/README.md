# Ukkei · independent prototype

A responsive, runnable smart-home prototype rebuilt independently of Lovable. It preserves Ukkei's cream / forest-green visual identity, Figtree body text and Fraunces headings observed at `https://ukkei.lovable.app`, while adding a desktop layout, room views and an integrated SkyShade assistant.

## Static showcase (GitHub Pages)

```sh
npm ci
npm --prefix ../../cameras-app ci
npm run build:showcase
```

Publish only `showcase-dist/`. It is self-contained, supports subdirectory hosting,
and runs the same fixed Demo parser and validator locally without an API server.
The camera document retains its no-network CSP. No environment credentials,
Home Assistant configuration or private vault files are copied into the build.

Demo is the default on every reload. Optionally, **Settings → Connections** lets
the owner enter an HA origin and long-lived token. **Test & save** reads only
`light.bedroom_artika_skyshade`, then saves the connection in that browser's
localStorage. The token is never echoed in the settings form. **Forget
connection** removes it and locks other tabs on their next action. A changed
address requires a fresh token entry. Choose **Live** explicitly to control the
lamp. Unlike the protected Node preview, this version calls HA directly from
the owner's browser; it has no shared server password or server-side token.

The browser connection reuses the fixed-target backend and strict Live grammar:
only the approved lamp's state and light services, plus the separately approved
`timer.ukkei_skyshade_sleep_timer` helper and read-only readiness of
`automation.ukkei_skyshade_auto_off`, are allowed. It never requests HA's
full entity list. Lamp scenes use one combined light service, not HA scenes.

For the GitHub Pages origin, HA must allow **`https://owenl-hk.github.io`** (no
repository path). On Owen's observed HA 2026.11.2, append it in **Settings →
System → Network → HTTP server → CORS allowed origins**, preserving other
entries. Saving restarts HA and requires confirmation within five minutes;
see [the HTTP integration documentation](https://www.home-assistant.io/integrations/http/).
Do not change HA settings without the owner's approval.

CORS does not provide network access or override browser HTTPS/local-network
security. The phone must reach the configured HA address (for a private address,
via its LAN or Tailscale). An HTTPS HA endpoint is preferable. The separate
password-protected Live preview still provides its original server-side bridge.

## Run anywhere

Requires Node.js 22 or newer. The simulated camera UI uses the existing React/Vite package in `cameras-app/` at build time. Demo needs no account, API key, database, cloud service or external build service. The Node server serves the installed hls.js player to signed-in Live users only.

```sh
cd prototypes/ukkei
npm ci
npm --prefix ../../cameras-app ci
npm run build
npm test
npm start
# Open http://localhost:4173
```

Set `PORT` to change the listening port. `DEVICE_BACKEND=mock` is the default. The optional, explicitly configured Home Assistant backend is described below; missing credentials or an unknown backend fail closed at startup. Production start serves the checked-in ES modules and the compiled camera assets directly, with no watcher or development compiler. Google Fonts is optional; system font fallbacks work if it is unavailable.

## What works

- Home overview, per-room filtering and room pages for the eight sample appliances.
- Appliance power, light brightness, white temperature, preset and custom colours.
- Goodnight, Movie night and Morning scenes. Essential appliances are not turned off by scenes.
- Add-appliance journeys for smart devices and ESP32 retrofit **concepts**, plus appliance renaming and room assignment.
- SkyShade chat with on/off, brightness, warmth, colours, scheduling and cancellation; off-list actions are refused by the server validator.
- Expandable validation traces, undo, activity, one-off schedules, run-now and cancellation.
- Browser-local persistence, reset confirmation and home name preferences.
- Cameras in the main navigation and a Home shortcut: six simulated feeds, platform/room filters, grid/single layouts, privacy, IR night vision, PTZ, PNG snapshots, demo onboarding and a camera event timeline.
- Responsive phone layout, manifest and home-screen icons. No service worker or offline promise.

## SkyShade integration

`server/skyshade/` reuses the planner, tool registry and strict validator from the SkyShade prototype authored in session `e6e994a7e7904923821f2b3434dd8a8a`, imported from commit `76996e1` on `devin/skyshade-ai-chat`. This is source integration, not an iframe or dependency on another running app.

The independent app calls its own `POST /api/chat`. A message becomes proposed tools, then each call is validated against the fixed allowlist and original `skyshade_bedroom` light. If **any** call fails, the transaction is rejected; the browser applies none. It never uses arbitrary device IDs or caller-supplied tool names as authority. Other appliances have manual mock controls only.

The demo is explicitly a **rule-based parser, not a connected LLM**. The imported module contains the original Claude / OpenAI adapters for future integration, but this app exposes no provider selection, API key form, or route that invokes them. No paid model is used. The app does not keep server-side chat histories or accept credentials.

## State and timing

Home state is stored under `ukkei-independent-v1` in browser localStorage. Separate browsers have separate demo homes. No data is sent to Lovable or a backend database. Chat sends the current mock SkyShade snapshot and request to this app's same-origin validator; it does not contact devices.

Schedules are one-off, in the browser's local IANA timezone. Relative requests are converted into that timezone on the server. An ambiguous "dim at 10" means 22:00, matching the SkyShade prototype. The browser executes schedules while open and catches up when reopened; this is **not an always-on home automation service**. Resetting the browser demo removes all schedules. Moving to a different timezone after scheduling retains the originally chosen instant.

## Approved Live mode (protected Node server)

Owen separately approved real control of **only `light.bedroom_artika_skyshade`**. Start with `DEVICE_BACKEND=home_assistant`, `HA_BASE_URL` set to the Home Assistant origin (including its port if needed), and `HA_TOKEN` plus a separate 12–512 character `UKKEI_APP_PASSWORD` supplied securely in the server process environment. This Node-served variant has no HA credential form or general-purpose HA proxy. Keep its runtime credentials out of source, startup command arguments and browser storage. The static showcase above is a separately approved browser-direct variant, with credentials entered only by the owner on their browser.

The server must be able to reach HA, for example through its own Tailscale connection. The phone/browser uses only this website's HTTPS URL and needs no Tailscale connection of its own. The Devin App URL additionally requires Devin organization sign-in. A separately published HTTPS endpoint can serve the same app without a Devin account: anonymous visitors get Demo, while every real-lamp state/control request requires an owner session. Missing or weak owner passwords fail Live startup closed.

Choose Live and sign in with the home password. The server issues a random, 24-hour, host-only HttpOnly/Secure/SameSite=Strict cookie; passwords and session tokens are never stored in localStorage. An active session opens in Live automatically. You can switch to Demo at any time; sign out in Settings to invalidate the session and stay in Demo after reloading. Login failures are rate limited globally, so protection does not depend on a proxy's client IP. Sessions are in memory and a server restart requires signing in again. Public access must use HTTPS.

A Cloudflare Quick Tunnel can provide a **temporary testing link**, without a Cloudflare account: `cloudflared tunnel --url http://localhost:<protected-port>`. Check that anonymous `/api/live/state` returns 401 before exposure. Never forward a legacy unauthenticated server. The URL changes on tunnel restart and works only while the server, VM and tunnel are active; it is not 24/7 hosting and cannot wake a sleeping VM. Permanent public hosting is separate work.

Each tab starts in Demo. Choose **Live → Connect SkyShade** to read the real lamp and opt into immediate chat/manual controls. The backend pins every GET and light service payload to the approved entity, revalidates all tools and serializes commands. Live chat accepts a complete, positive, single-command grammar, not fragments found inside free-form prose. Try `Turn off the bedroom light`, `Set brightness to 40%`, `Set warmth to 3000 K` or `Make it warm orange`. Questions, unrecognized targets, delays and compound requests refuse without a write. Each accepted request makes at most one HA service call. Source URLs, entity overrides and other-room requests cannot redirect it. Upstream credentials/bodies are never returned; uncertain command delivery is reported honestly, without automatic retries.

Live opens on **Home**, with the real SkyShade power, brightness, warmth presets,
colour picker and lamp-only Movie night, Unwind, Reading and Daylight scenes.
The Assistant is optional. Rooms shows only the connected bedroom lamp. New
browser connections default to `https://homeassistant.taildd698b.ts.net`.

The **sleep timer** uses one native HA helper and one automation. Starting or
replacing it affects only `timer.ukkei_skyshade_sleep_timer`; its `timer.finished`
event turns off only `light.bedroom_artika_skyshade`. Cancel uses `timer.cancel`,
never `timer.finish`, and does not change the lamp. Allowed durations are 5, 15,
30, 60 and 120 minutes. It keeps running after Safari closes or Demo is selected;
starts are refused if the paired auto-off automation is missing or disabled,
while cancelling an existing timer remains available.
HA must stay online (HA does not emit a missed finish event during downtime).
The helper restores its state across HA restarts, but this is not a guarantee
that an auto-off missed during downtime will execute afterward.

Owner-approved setup is in `scripts/setup-sleep-timer.mjs`, using HA's
[timer collection API](https://github.com/home-assistant/core/blob/dev/homeassistant/components/timer/__init__.py)
and [automation config API](https://github.com/home-assistant/core/blob/dev/homeassistant/components/config/automation.py).
It needs server-side `HA_BASE_URL` and `HA_TOKEN`, refuses to overwrite existing
fixed IDs, and requires Node 22+ for its native WebSocket client. It
creates an idle helper without starting a timer or calling a lamp
service. Never run it without approval. The automation ID is
`ukkei_skyshade_sleep_timer_auto_off`.

Other schedules and Undo remain Demo-only; browser demo timers pause while Live
is selected. Appliances besides SkyShade stay simulated. Live lamp state,
chat and activity are per-tab/in-memory; real state is read from HA, not
localStorage. Reset demo does not reset the real lamp or
cancel a native HA timer. Settings pauses live polling so form edits and taps
are not replaced by background renders.

API checks use a fake HA transport and never touch hardware. Real-device verification is a separate explicitly approved browser walkthrough. This is still a single-owner prototype, not a multi-home production service.

### Jooan CAM720 (view-only)

Protected Live Home discovers the camera server-side after owner sign-in.
Ukkei looks for a `camera.…` entity whose Home Assistant friendly name contains
`CAM720` (case-insensitive). If no name matches, it uses the only camera if
there is exactly one; otherwise the panel stays hidden. A successful pick is
cached until restart. To pin a specific camera instead, set the optional
`HA_CAMERA_ENTITY` on the Node server to its exact `camera.…` entity ID.

Every camera request requires the owner session. Live Home tries receive-only
WebRTC first. Ukkei relays Home Assistant's ICE configuration and signaling
for the chosen camera, but does not relay WebRTC media. The browser and remote
peer must be able to connect and negotiate a playable codec; a browser that
plays HEVC over HLS may not negotiate HEVC over WebRTC. Signaling failure,
ICE disconnect, or six seconds without video progress switches to HLS,
both during startup and after playback begins.
The active panel's `data-camera-transport` shows the path after playback starts.

The server uses `HA_TOKEN` to authenticate its Home Assistant WebSocket and
proxies HLS playlists and fragments under the owner session. The entity list,
HA API origin, HA token and HLS stream token never reach the browser. WebRTC
signaling does include ICE peer addresses needed to establish the connection.
On HLS, Live Home prefers a same-origin copy of hls.js when Media Source
Extensions are available, otherwise it uses native HLS if supported.
If HLS is unavailable or cannot play (for example, without HEVC support for an
H.265 camera), it tries MJPEG and then snapshots every five seconds.
Switching to Demo, signing out or leaving Live Home closes the feed.
The HLS proxy forwards query strings to the fixed HA media routes and allows
up to 15 seconds for a blocking playlist reload. Active requests keep the
camera lease alive; they do not extend or bypass the owner session.
For camera failures, check the server's `ha_camera_failed` log lines:
`phase`, upstream HTTP `status` (or `null` if none), and a fixed `reason`.
The logs omit URLs, credentials and upstream response text.
The browser also warns once per failed playback transport with a fixed reason
and no URL, so a fast MJPEG failure can be distinguished from an HLS failure.

The static GitHub Pages showcase has no owner-password session, so its cameras
stay simulated. An HA signed image URL is itself a credential usable until
it expires, not a substitute for Ukkei's owner-session check.

## Cameras in the same preview

The Cameras page reuses `cameras-app/` components and shared sample data, compiled with `npm run build:ukkei` into `public/cameras/` (generated, git-ignored). A same-origin frame isolates the camera UI's Tailwind styles from the main app, while keeping Ukkei's navigation visible. It does **not** embed a separately hosted app or run the camera server.

The Ukkei build selects a browser-only `demoApi` adapter. Camera controls and events are saved under `ukkei-cameras-demo-v1` in localStorage; Reset demo clears them too. No credential/source-address inputs are shown, supplied connection fields are discarded, restored cameras are forced to simulated mode, and real camera mode cannot be enabled (even when the separate lamp-only Live mode is selected). A camera-specific Content Security Policy independently blocks connection requests, media, and nested frames. Platform descriptions explain possible future integrations, not connected hardware.

Camera adapter and original camera-server regression tests: `npm --prefix ../../cameras-app test` from this directory. The original standalone camera build/server remains separate and unchanged in behavior.

## Product decisions made without waking Owen

The fixed parser refuses negated commands and multi-day cancellations rather than guessing or applying a partial request. Use positive commands and one cancellation day at a time; "Cancel all schedules" is the explicit all-days action.

Explicit "tomorrow" schedules preserve the next local calendar day through a server-validated day field; they never silently run today. Catch-up replays overdue actions by due time. If another tab changes the home during a chat request, the older request is discarded and a retry is offered instead of overwriting newer edits.

When another tab saves or resets the Demo home, open Demo dialogs close with a
notice so stale appliance edits cannot claim success against an older snapshot.
Home and appliance names wrap within the page on narrow screens.

| Question                                                 | Pick                                                                                                                                              |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replace Lovable or fork it?                              | Independent app; leave the current Lovable app untouched.                                                                                         |
| Where should the source live with no app repo available? | Isolated `prototypes/ukkei/` directory in the reachable private vault repo, easy to extract later.                                                |
| Preserve the design or redesign?                         | Keep Ukkei's observed cream/forest identity, add a responsive desktop shell and phone bottom navigation.                                          |
| Which first journeys?                                    | Home, Rooms, appliance controls, scenes, onboarding, SkyShade assistant, Activity and Settings.                                                   |
| How to integrate SkyShade?                               | Reuse its planner, tool schemas and validator in the same-origin server; keep chat scoped to the original bedroom light.                          |
| Which AI/provider?                                       | Zero-cost built-in parser, plainly labelled; no paid key or pretend LLM.                                                                          |
| What does the Demo/Live switch do?                       | Demo works immediately. Following Owen's separate approval, configured Live controls only the bedroom SkyShade; all other devices stay simulated. |
| Is an ESP32 device actually installed?                   | No: virtual appliance / retrofit concept only, not wiring instructions or a real installation.                                                    |
| Accounts or cloud storage?                               | No login in the app, per-browser demo state, no external application database. Devin hosting still requires authorized access.                    |
| How should schedules work?                               | One-off local-time schedules while open, catch up on reopening, visible limitations plus Run now.                                                 |
| Include cameras and real integrations?                   | The protected Live Home connects SkyShade and optionally shows the configured Jooan camera. The Cameras page stays simulated.                        |
| How can Owen try it?                                     | A pinned, organization-authorized Devin App with standard Node start instructions for independent hosting. Its session must remain unarchived.    |

## Hosting lifecycle

The Devin App is served by its managing session. Visits wake a sleeping session. Archiving/ending this session, including archiving its parent, takes the app offline until restored or redeployed. The source and standard start command do not depend on Devin hosting.

This is a prototype, not a production smart-home control service. Real connections are limited to the approved bedroom SkyShade, its dedicated sleep timer and the optional view-only Jooan camera on the protected server. All other cameras, appliances and schedules remain demos.
