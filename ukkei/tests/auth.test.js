import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server/index.js";

const env = {
  DEVICE_BACKEND: "home_assistant",
  HA_BASE_URL: "https://ha.example.test",
  HA_TOKEN: "fake-ha-token",
  UKKEI_APP_PASSWORD: "fake-owner-password-for-tests",
};
test("the mock server has no live camera even with a camera entity configured", async (t) => {
  const fetchImpl = t.mock.fn();
  const server = createServer({
    env: { ...env, DEVICE_BACKEND: "mock", HA_CAMERA_ENTITY: "camera.test_jooan" },
    fetchImpl,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/live/camera`);
  assert.equal(response.status, 403);
  assert.equal(fetchImpl.mock.callCount(), 0);
});

test("an owner session can stream only once and can stop or revoke that stream", { timeout: 5000 }, async (t) => {
  const contentType = "multipart/x-mixed-replace; boundary=frame";
  const frame = "--frame\r\nContent-Type: image/jpeg\r\n\r\nframe\r\n";
  let streamSignal, closeStream;
  const fetchImpl = t.mock.fn(async (url, options) => {
    assert.equal(options.headers.Authorization, `Bearer ${env.HA_TOKEN}`);
    assert.equal(options.redirect, "error");
    if (url === `${env.HA_BASE_URL}/api/camera_proxy_stream/camera.test_jooan`) {
      streamSignal = options.signal;
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(frame));
          closeStream = () => controller.close();
        },
      });
      return new Response(body, { headers: { "Content-Type": contentType } });
    }
    assert.equal(url, `${env.HA_BASE_URL}/api/camera_proxy/camera.test_jooan`);
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
      headers: { "Content-Type": "image/jpeg", "X-Internal": env.HA_TOKEN },
    });
  });
  const server = createServer({
    env: { ...env, HA_CAMERA_ENTITY: "camera.test_jooan" },
    fetchImpl,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const endpoint = base + "/api/live/camera";
  const post = (path, body, cookie = "") =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    });
  const view = "b3307412-a03b-4fa7-bdfc-149bc94ae3cf";
  const statusPath = `?format=status&view=${view}`;
  for (const query of ["", "?format=snapshot", statusPath]) {
    assert.equal((await fetch(endpoint + query)).status, 401);
  }
  assert.equal(fetchImpl.mock.callCount(), 0);
  const login = await post("/api/session/login", { password: env.UKKEI_APP_PASSWORD });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const headers = { Cookie: cookie };
  const snapshot = await fetch(endpoint + "?format=snapshot&entity=camera.other", { headers });
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.headers.get("content-type"), "image/jpeg");
  assert.equal(snapshot.headers.get("cache-control"), "no-store");
  assert.equal(snapshot.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(snapshot.headers.get("x-internal"), null);
  assert.deepEqual(new Uint8Array(await snapshot.arrayBuffer()), new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  const stream = await fetch(`${endpoint}?view=${view}`, { headers });
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get("content-type"), contentType);
  const reader = stream.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), frame);
  const status = () => fetch(endpoint + statusPath, { headers }).then((r) => r.json());
  assert.deepEqual(await status(), { active: true });
  for (const query of ["", `?view=${view}`, "?view=another-tab"]) {
    assert.equal((await fetch(endpoint + query, { headers })).status, 409);
  }
  assert.equal(fetchImpl.mock.callCount(), 2);
  closeStream();
  assert.equal((await reader.read()).done, true);
  assert.deepEqual(await status(), { active: false });

  const disconnected = await fetch(`${endpoint}?view=${view}`, { headers });
  const upstreamAbort = new Promise((resolve) =>
    streamSignal.addEventListener("abort", resolve, { once: true }),
  );
  await disconnected.body.cancel();
  await upstreamAbort;
  assert.deepEqual(await status(), { active: false });

  const stopped = await fetch(`${endpoint}?view=${view}`, { headers });
  const stoppedReader = stopped.body.getReader();
  await stoppedReader.read();
  assert.equal((await post("/api/live/camera/stop", { view }, "")).status, 401);
  assert.equal((await post("/api/live/camera/stop", { view: "other" }, cookie)).status, 200);
  assert.equal(streamSignal.aborted, false);
  assert.equal((await post("/api/live/camera/stop", { view }, cookie)).status, 200);
  await assert.rejects(stoppedReader.read());
  assert.equal(streamSignal.aborted, true);
  assert.deepEqual(await status(), { active: false });

  const newStream = await fetch(`${endpoint}?view=${view}`, { headers });
  const newReader = newStream.body.getReader();
  assert.equal(new TextDecoder().decode((await newReader.read()).value), frame);
  assert.equal((await post("/api/session/logout", {}, cookie)).status, 200);
  await assert.rejects(newReader.read());
  assert.equal(streamSignal.aborted, true);
  assert.equal((await fetch(endpoint, { headers })).status, 401);
  assert.equal(fetchImpl.mock.callCount(), 5);
});

test("configured real hardware fails closed without a separate strong home password", () => {
  for (const password of [
    undefined,
    "short",
    "            ",
    "x".repeat(513),
  ]) {
    assert.throws(
      () => createServer({ env: { ...env, UKKEI_APP_PASSWORD: password } }),
      /UKKEI_APP_PASSWORD/,
    );
  }
});
test("only signed-in Node Live discovers and caches the eligible camera", async (t) => {
  const camera = (id, friendly_name) => ({
    entity_id: `camera.${id}`,
    attributes: { friendly_name },
  });
  const spare = camera("spare", "Spare camera");
  const model = camera("study", "cam720 test device");
  for (const [states, override, picked] of [
    [[spare, model], undefined, model],
    [[spare], undefined, spare],
    [[spare, camera("other", "Other model")], undefined, undefined],
    [[], undefined, undefined],
    [[spare, model], spare.entity_id, spare],
  ]) {
    await t.test(override ? "explicit entity wins" : `auto: ${picked?.entity_id || "none"}, ${states.length} candidates`, async () => {
      const fetchImpl = t.mock.fn((url, options) => {
        assert.equal(options.headers.Authorization, `Bearer ${env.HA_TOKEN}`);
        const path = new URL(url).pathname;
        if (path === "/api/states")
          return Response.json([...states, camera("bad/path", "CAM720 fake")]);
        if (path === "/api/states/light.bedroom_artika_skyshade")
          return Response.json({ entity_id: "light.bedroom_artika_skyshade", state: "on" });
        assert.equal(path, `/api/camera_proxy/${picked?.entity_id}`);
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
          headers: { "Content-Type": "image/jpeg" },
        });
      });
      const server = createServer({ env: { ...env, HA_CAMERA_ENTITY: override }, fetchImpl });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const state = base + "/api/live/state";
        const snapshot = base + "/api/live/camera?format=snapshot";
        assert.equal((await fetch(state)).status, 401);
        assert.equal((await fetch(snapshot)).status, 401);
        assert.equal(fetchImpl.mock.callCount(), 0);
        const login = await fetch(base + "/api/session/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: env.UKKEI_APP_PASSWORD }),
        });
        const headers = { Cookie: login.headers.get("set-cookie").split(";")[0] };
        const results = await Promise.all([fetch(state, { headers }), fetch(state, { headers })]);
        for (const result of results) {
          const payload = await result.text();
          assert.equal(JSON.parse(payload).cameraEnabled, Boolean(picked));
          assert.doesNotMatch(payload, /camera\.|test device|ha\.example\.test|fake-ha-token/);
        }
        const image = await fetch(snapshot, { headers });
        assert.equal(image.status, picked ? 200 : 403);
        await image.arrayBuffer();
        const stateQueries = fetchImpl.mock.calls.filter(({ arguments: [url] }) => url.endsWith("/api/states"));
        assert.equal(stateQueries.length, override ? 0 : 1);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  }
});

test("anonymous and forged sessions never read or control HA; secure login/logout protect both", async () => {
  let calls = 0;
  const server = createServer({
    env: { ...env, HA_CAMERA_ENTITY: "camera.test_jooan" },
    fetchImpl: async () => {
      calls++;
      return Response.json({
        entity_id: "light.bedroom_artika_skyshade",
        state: "on",
        attributes: { brightness: 102 },
      });
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, cookie = "", origin) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        ...(origin ? { Origin: origin } : {}),
      },
      body: JSON.stringify(body),
    });
  try {
    assert.equal((await fetch(base + "/")).status, 200);
    const redirect = await fetch(base + "/?view=home", {
      redirect: "manual",
      headers: {
        "X-Forwarded-Proto": "http",
        "X-Forwarded-Host": "home.example.test",
      },
    });
    assert.equal(redirect.status, 308);
    assert.equal(
      redirect.headers.get("location"),
      "https://home.example.test/?view=home",
    );
    const insecureLogin = await fetch(base + "/api/session/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Proto": "http",
      },
      body: JSON.stringify({ password: env.UKKEI_APP_PASSWORD }),
    });
    assert.equal(insecureLogin.status, 403);
    assert.equal(insecureLogin.headers.get("set-cookie"), null);
    assert.equal(
      (await fetch(base + "/api/health").then((r) => r.json())).authenticated,
      false,
    );
    for (const cookie of ["", "__Host-ukkei_owner=" + "x".repeat(43)]) {
      assert.equal(
        (await fetch(base + "/api/live/state", { headers: { Cookie: cookie } }))
          .status,
        401,
      );
      for (const path of ["/api/live/chat", "/api/live/control"])
        assert.equal(
          (
            await post(
              path,
              {
                message: "Turn off",
                tool: "light_turn_off",
                arguments: { device_id: "skyshade_bedroom" },
              },
              cookie,
            )
          ).status,
          401,
        );
    }
    assert.equal(calls, 0);
    const bad = await post("/api/session/login", { password: "wrong" });
    assert.equal(bad.status, 401);
    assert.equal(bad.headers.get("set-cookie"), null);
    assert.equal(
      (
        await post(
          "/api/session/login",
          { password: env.UKKEI_APP_PASSWORD },
          "",
          "https://evil.test",
        )
      ).status,
      403,
    );
    const login = await post("/api/session/login", {
      password: env.UKKEI_APP_PASSWORD,
    });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get("set-cookie");
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"])
      assert.ok(setCookie.includes(flag));
    const cookie = setCookie.split(";")[0];
    assert.ok(!cookie.includes(env.UKKEI_APP_PASSWORD));
    assert.equal(
      (await fetch(base + "/api/live/state", { headers: { Cookie: cookie } }))
        .status,
      200,
    );
    assert.equal(calls, 1);
    const result = await post("/api/session/logout", {}, cookie);
    assert.equal(result.status, 200);
    assert.ok(result.headers.get("set-cookie").includes("Max-Age=0"));
    assert.equal(
      (await fetch(base + "/api/live/state", { headers: { Cookie: cookie } }))
        .status,
      401,
    );
    assert.equal(calls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("failed public login attempts are rate limited before reaching hardware", async () => {
  const server = createServer({
    env,
    fetchImpl: () => {
      throw new Error("Unauthenticated code must not contact HA");
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    for (let i = 0; i < 11; i++) {
      const result = await fetch(
        `http://127.0.0.1:${server.address().port}/api/session/login`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: "wrong" }),
        },
      );
      assert.equal(result.status, i < 10 ? 401 : 429);
      if (i === 10) assert.ok(Number(result.headers.get("retry-after")) > 0);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
