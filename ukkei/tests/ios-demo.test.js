import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const web = new URL("../ios/Ukkei/Web/", import.meta.url);
const read = (path) => readFile(new URL(path, web), "utf8");

test("iOS Demo bundles its planner but no browser-direct HA connection", async () => {
  const [app, files] = await Promise.all([read("app.js"), readdir(web)]);
  assert.ok(app.includes("Use the iPhone app"), "expected the iOS Demo build");
  assert.ok(
    !/browser-ha-form|Long-lived access token|homeassistant\.tail|Bearer|\/api\/states|\/api\/services/.test(app),
    "the bundle must not contain browser-direct HA code",
  );
  assert.deepEqual(files.filter((name) => name.endsWith(".js")), ["app.js"]);
});

test("iOS Demo home and camera pages only load local assets", async () => {
  const [home, cameras, style] = await Promise.all([
    read("index.html"), read("cameras/index.html"), read("style.css"),
  ]);
  for (const document of [home, cameras]) {
    assert.match(document, /Content-Security-Policy" content="default-src 'none'/);
    assert.doesNotMatch(document, /(?:src|href)="(?:https?:)?\//);
  }
  assert.doesNotMatch(style, /fonts\.(?:googleapis|gstatic)\.com/);
});
