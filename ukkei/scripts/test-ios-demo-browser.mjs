import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, extname, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = fileURLToPath(new URL("../ios/Ukkei/Web", import.meta.url));
const mime = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const requests = [];
const server = createServer(async (req, res) => {
  requests.push(req.url);
  try {
    const asset = resolve(root, "." + new URL(req.url, "http://localhost").pathname);
    assert(asset.startsWith(root + sep));
    const data = await readFile(asset);
    res.writeHead(200, { "Content-Type": mime[extname(asset)], "Access-Control-Allow-Origin": "*" });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const origin = "http://ukkei-demo.test:" + server.address().port;
const profile = await mkdtemp(join(tmpdir(), "ukkei-ios-chrome-"));
const chrome = spawn(process.env.CHROME_PATH || "google-chrome", ["--headless", "--no-sandbox", "--disable-gpu",
  "--disable-background-networking", "--no-proxy-server",
  "--host-resolver-rules=MAP ukkei-demo.test 127.0.0.1", "--remote-debugging-port=0", "--user-data-dir=" + profile], { stdio: "ignore" });
let ws;
try {
  let port;
  for (let i = 0; i < 80 && !port; i++) {
    port = (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n")[0];
    if (!port) await delay(100);
  }
  assert(port, "Chrome did not start");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((ready, reject) => {
    ws.addEventListener("open", ready, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const pending = new Map(), external = [], exceptions = [];
  let nextId = 0;
  function send(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  ws.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      const wait = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) wait.reject(msg.error); else wait.resolve(msg.result);
    } else if (msg.method === "Fetch.requestPaused") {
      const { requestId, request } = msg.params;
      if (request.url.startsWith(origin + "/")) void send("Fetch.continueRequest", { requestId });
      else {
        external.push(request.url);
        void send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      }
    } else if (msg.method === "Runtime.exceptionThrown") {
      exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true });
    return result.result.value;
  };
  const until = async (expression) => {
    for (let i = 0; i < 80; i++) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error(`Missing browser state: ${expression}; JS errors: ${JSON.stringify(exceptions)}`);
  };
  await send("Page.navigate", { url: origin + "/index.html" });
  await until("!!document.querySelector('[data-nav=assistant]')");
  assert.equal(await evaluate("isSecureContext"), false);
  assert.equal(await evaluate('typeof crypto.randomUUID'), "undefined");
  assert.equal(await evaluate('typeof navigator.locks'), "undefined");
  assert.equal(await evaluate('typeof navigator.clipboard'), "undefined");
  assert.equal(await evaluate("!!document.querySelector('[data-action=live]')"), false);
  await evaluate("document.querySelector('[data-nav=assistant]').click()");
  await evaluate("document.querySelector('[data-prompt=\"Set brightness to 65%\"]').click()");
  await until("document.querySelector('.messages')?.textContent.includes('Set your bedroom Skyshade to 65%')");
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('ukkei-independent-v1')).devices.find(x => x.id === 'skyshade_bedroom').brightness"), 65);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(await evaluate("JSON.parse(localStorage.getItem('ukkei-independent-v1')).activity[0].id"), uuid);
  await send("Page.reload");
  await until("document.querySelector('.messages')?.textContent.includes('Set your bedroom Skyshade to 65%')");
  await evaluate("document.querySelector('[data-nav=settings]').click()");
  await until("document.querySelector('.settings-grid')?.textContent.includes('works offline')");
  assert.equal(await evaluate("!!document.querySelector('#browser-ha-form')"), false);
  await evaluate("document.querySelector('[data-nav=cameras]').click()");
  await until("document.querySelector('.camera-frame')?.contentDocument?.getElementById('root')?.children.length > 0");
  const cameraDocument = "document.querySelector('.camera-frame').contentDocument";
  const cameraButton = (label) => "[..." + cameraDocument + ".querySelectorAll('button')].find(button => button.textContent.trim() === " + JSON.stringify(label) + ")";
  await until("!!" + cameraButton("Add demo camera"));
  await evaluate(cameraButton("Add demo camera") + ".click()");
  await until("!!" + cameraDocument + ".querySelector('form button[type=submit]')");
  await evaluate(cameraDocument + ".querySelector('form').requestSubmit()");
  const cameraState = "JSON.parse(localStorage.getItem('ukkei-cameras-demo-v1'))";
  await until(cameraState + "?.cameras[0].id.startsWith('cam-')");
  assert.match(await evaluate(cameraState + ".cameras[0].id.slice(4)"), uuid);
  assert.match(await evaluate(cameraState + ".events[0].id"), uuid);
  assert.deepEqual(exceptions, []);
  assert.deepEqual(external, []);
  assert(!requests.some((path) => path.startsWith("/api/")));
  console.log("PASS: both iOS Demo bundles used UUID fallbacks without secure-context APIs, saved mock changes and made zero external/API requests.");
} finally {
  ws?.close();
  server.close();
  const exited = new Promise((ready) => chrome.once("exit", ready));
  chrome.kill();
  await Promise.race([exited, delay(2000)]);
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
