import assert from "node:assert/strict";

process.env.ASEPFREEAFK_LOCAL_MEMORY = "1";
const { handleRelayRequest } = await import("../netlify/functions/relay.mjs");

async function call(path, opts = {}) {
  const req = new Request(`https://asepfreeafk.netlify.app${path}`, opts);
  return handleRelayRequest(req);
}

// 1. Health check
{
  const res = await call("/api/health");
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.service, "asepfreeafk-relay");
  console.log("PASS 1: GET /api/health");
}

const ROOM = "ASEP-R8";
const PIN = "rahasia123";
const DEV_KEY = "dev-olive-unique-key-999111";

// 2. Broadcaster pushes telemetry (registers custom room + password + deviceKey)
{
  const res = await call("/api/push/telemetry", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Room-Id": ROOM,
      "X-Room-Pin": PIN,
      "X-Device-Key": DEV_KEY,
    },
    body: JSON.stringify({
      deviceName: "Redmi Note 12",
      batteryLevel: 79,
      batteryTempC: 34.2,
      cpuTempC: 42.5,
      isCharging: true,
      chargeBypassSupported: true,
      chargeBypassActive: true,
      chargeLimitPercent: 80,
      screenMode: "PANEL_OFF",
      screenOff: true,
      afkActive: true,
      afkStartedAt: Date.now() - 120_000,
      targetPackage: "com.roblox.client",
      targetAppName: "Roblox",
      targetForeground: true,
      cpuCapPercent: 45,
      downscalePercent: 60,
      refreshRateHz: 30,
      memoryUsedPct: 58,
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.viewerActive, false);
  assert.deepEqual(data.commands, []);
  console.log("PASS 2: POST /api/push/telemetry (initial registration)");
}

// 3. Viewer with WRONG PIN must be rejected with 403
{
  const res = await call(`/api/view/state?room=${ROOM}`, {
    method: "GET",
    headers: { "X-Room-Pin": "000000" },
  });
  assert.equal(res.status, 403);
  console.log("PASS 3: GET /api/view/state rejects wrong PIN (403)");
}

// 4. Viewer with CORRECT PIN marks viewerActive = true
{
  const res = await call(`/api/view/state?room=${ROOM}`, {
    method: "GET",
    headers: { "X-Room-Pin": PIN },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.telemetry.deviceName, "Redmi Note 12");
  assert.equal(data.telemetry.batteryTempC, 34.2);
  console.log("PASS 4: GET /api/view/state returns telemetry & marks viewer active");
}

// 5. Viewer queues TAP & SNAPSHOT commands
{
  const res1 = await call("/api/view/command", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Room-Id": ROOM,
      "X-Room-Pin": PIN,
    },
    body: JSON.stringify({ type: "TAP", payload: { xNorm: 0.42, yNorm: 0.77 } }),
  });
  assert.equal(res1.status, 200);

  const res2 = await call("/api/view/command", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Room-Id": ROOM,
      "X-Room-Pin": PIN,
    },
    body: JSON.stringify({ type: "SNAPSHOT" }),
  });
  assert.equal(res2.status, 200);
  console.log("PASS 5: POST /api/view/command queues TAP and SNAPSHOT");
}

// 6. Broadcaster next telemetry poll sees viewerActive=true, requestedSnapshot=true, and receives commands
{
  const res = await call("/api/push/telemetry", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Room-Id": ROOM,
      "X-Room-Pin": PIN,
    },
    body: JSON.stringify({ deviceName: "Redmi Note 12", batteryLevel: 79, batteryTempC: 34.1 }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.viewerActive, true);
  assert.equal(data.requestedSnapshot, true);
  assert.equal(data.commands.length, 2);
  assert.equal(data.commands[0].type, "TAP");
  assert.equal(data.commands[0].payload.xNorm, 0.42);
  assert.equal(data.commands[1].type, "SNAPSHOT");
  console.log("PASS 6: Broadcaster receives viewerActive=true + queued commands");
}

// 7. Broadcaster uploads JPEG frame & viewer fetches exact binary bytes
{
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const upRes = await call("/api/push/frame", {
    method: "POST",
    headers: {
      "Content-Type": "image/jpeg",
      "X-Room-Id": ROOM,
      "X-Room-Pin": PIN,
      "X-Frame-Width": "540",
      "X-Frame-Height": "1200",
    },
    body: fakeJpeg,
  });
  assert.equal(upRes.status, 200);
  const upData = await upRes.json();
  assert.equal(upData.seq, 1);
  assert.equal(upData.sizeBytes, fakeJpeg.byteLength);

  const dlRes = await call(`/api/view/frame?room=${ROOM}`, {
    method: "GET",
    headers: { "X-Room-Pin": PIN },
  });
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers.get("content-type"), "image/jpeg");
  assert.equal(dlRes.headers.get("x-frame-seq"), "1");
  const bytes = new Uint8Array(await dlRes.arrayBuffer());
  assert.deepEqual(bytes, fakeJpeg);
  console.log("PASS 7: Binary JPEG frame upload & download match byte-for-byte");
}

// 8. Broadcaster sends command ACK & viewer sees it
{
  const ackRes = await call("/api/push/ack", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Room-Id": ROOM,
      "X-Room-Pin": PIN,
    },
    body: JSON.stringify({ id: "cmd1", type: "TAP", ok: true, message: "Tap (453, 1848) sukses" }),
  });
  assert.equal(ackRes.status, 200);

  const viewRes = await call(`/api/view/state?room=${ROOM}&passive=1`, {
    method: "GET",
    headers: { "X-Room-Pin": PIN },
  });
  const viewData = await viewRes.json();
  assert.equal(viewData.acks.length, 1);
  assert.equal(viewData.acks[0].message, "Tap (453, 1848) sukses");
  assert.equal(viewData.frameMeta.seq, 1);
  console.log("PASS 8: Command ACK roundtrip & passive mode verified");
}

// 9. Same owner device updates custom password on SAME room; other device rejected
{
  const NEW_PW = "baruku2026";
  // Attacker device with different device key & wrong password -> rejected 403
  const hijackRes = await call("/api/push/telemetry", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Room-Id": ROOM,
      "X-Room-Pin": "wrongpw",
      "X-Device-Key": "other-phone-key-000000",
    },
    body: JSON.stringify({ deviceName: "Hacker" }),
  });
  assert.equal(hijackRes.status, 403);

  // Same owner phone updates password -> succeeds 200
  const ownerRes = await call("/api/push/telemetry", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Room-Id": ROOM,
      "X-Room-Pin": NEW_PW,
      "X-Device-Key": DEV_KEY,
    },
    body: JSON.stringify({ deviceName: "Redmi 8", batteryLevel: 80, batteryTempC: 33.8 }),
  });
  assert.equal(ownerRes.status, 200);

  // Old password no longer works for viewer (403)
  const oldViewer = await call(`/api/view/state?room=${ROOM}`, {
    method: "GET",
    headers: { "X-Room-Pin": PIN },
  });
  assert.equal(oldViewer.status, 403);

  // New custom password works for viewer (200)
  const newViewer = await call(`/api/view/state?room=${ROOM}`, {
    method: "GET",
    headers: { "X-Room-Pin": NEW_PW },
  });
  assert.equal(newViewer.status, 200);
  console.log("PASS 9: Custom password update by owner device + hijack protection verified");
}

console.log("\nALL 9 RELAY TESTS PASSED!");
