import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORE_NAME = "asepfreeafk-relay";
const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours inactivity expiry
const VIEWER_ACTIVE_WINDOW_MS = 22_000;
const COMMAND_TTL_MS = 90_000;
const MAX_FRAME_BYTES = 1_500_000; // 1.5 MB max JPEG/WebP frame
const MAX_HISTORY_POINTS = 72;
const MAX_PENDING_COMMANDS = 12;
const MAX_ACK_HISTORY = 25;

const ALLOWED_COMMANDS = new Set([
  "SNAPSHOT",
  "SCREEN_OFF",
  "SCREEN_ON",
  "SET_SCREEN_MODE",
  "TAP",
  "SWIPE",
  "KEYEVENT",
  "TOGGLE_BYPASS",
  "THERMAL_COOLDOWN",
  "RELAUNCH_GAME",
  "STOP_AFK",
]);

// Local in-memory fallback when running outside Netlify runtime (for local dev & automated tests)
const memoryBuckets = new Map();

function createMemoryStore() {
  return {
    async get(key, opts = {}) {
      const entry = memoryBuckets.get(key);
      if (!entry) return null;
      if (opts.type === "json") {
        return typeof entry.data === "string" ? JSON.parse(entry.data) : entry.data;
      }
      if (opts.type === "arrayBuffer") {
        return entry.data instanceof ArrayBuffer ? entry.data : null;
      }
      return entry.data;
    },
    async getWithMetadata(key, opts = {}) {
      const entry = memoryBuckets.get(key);
      if (!entry) return null;
      let data = entry.data;
      if (opts.type === "json" && typeof data === "string") {
        data = JSON.parse(data);
      }
      return { data, metadata: entry.metadata || {}, etag: entry.etag || "mem" };
    },
    async set(key, data, opts = {}) {
      memoryBuckets.set(key, {
        data,
        metadata: opts.metadata || {},
        etag: String(Date.now()),
      });
    },
    async setJSON(key, data, opts = {}) {
      memoryBuckets.set(key, {
        data: JSON.parse(JSON.stringify(data)),
        metadata: opts.metadata || {},
        etag: String(Date.now()),
      });
    },
    async delete(key) {
      memoryBuckets.delete(key);
    },
  };
}

const memoryStoreSingleton = createMemoryStore();

function getRelayStore() {
  if (process.env.ASEPFREEAFK_LOCAL_MEMORY === "1") {
    return { store: memoryStoreSingleton, storageMode: "memory" };
  }
  try {
    return {
      store: getStore({ name: STORE_NAME, consistency: "strong" }),
      storageMode: "netlify-blobs",
    };
  } catch {
    return { store: memoryStoreSingleton, storageMode: "memory" };
  }
}

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, X-Room-Id, X-Room-Pin, X-Device-Key, X-Frame-Width, X-Frame-Height, X-Original-Width, X-Original-Height, X-Captured-At",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    ...extra,
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders({ "Content-Type": "application/json; charset=utf-8" }),
  });
}

function normalizeRoomId(raw) {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (cleaned.length < 4 || cleaned.length > 32) return null;
  return cleaned;
}

function normalizePin(raw) {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw.trim();
  if (cleaned.length < 4 || cleaned.length > 32) return null;
  return cleaned;
}

function hashPin(roomId, pin) {
  return crypto
    .createHash("sha256")
    .update(`asepfreeafk:v1:${roomId}:${pin}`)
    .digest("hex");
}

function safeHashEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch {
    return false;
  }
}

function keysFor(roomId) {
  return {
    meta: `room/${roomId}/meta`,
    state: `room/${roomId}/state`,
    viewer: `room/${roomId}/viewer`,
    commands: `room/${roomId}/commands`,
    frameMeta: `room/${roomId}/frame_meta`,
    frame: `room/${roomId}/frame`,
    acks: `room/${roomId}/acks`,
  };
}

async function readJsonSafe(store, key) {
  try {
    return await store.get(key, { type: "json", consistency: "strong" });
  } catch {
    return null;
  }
}

function hashDeviceKey(deviceKey) {
  if (!deviceKey || typeof deviceKey !== "string" || deviceKey.trim().length < 8) return null;
  return crypto
    .createHash("sha256")
    .update(`asepfreeafk:dev:v1:${deviceKey.trim()}`)
    .digest("hex");
}

async function authenticateBroadcaster(store, roomId, pin, deviceKey, now) {
  const keys = keysFor(roomId);
  const incomingHash = hashPin(roomId, pin);
  const incomingDevHash = hashDeviceKey(deviceKey);
  const meta = await readJsonSafe(store, keys.meta);

  if (!meta || !meta.pinHash || now - (meta.lastPushAt || 0) > ROOM_TTL_MS) {
    const newMeta = {
      roomId,
      pinHash: incomingHash,
      deviceKeyHash: incomingDevHash,
      createdAt: now,
      lastPushAt: now,
    };
    await store.setJSON(keys.meta, newMeta);
    return { ok: true, meta: newMeta };
  }

  const pinMatches = safeHashEqual(meta.pinHash, incomingHash);
  const sameOwnerDevice =
    Boolean(meta.deviceKeyHash) &&
    Boolean(incomingDevHash) &&
    safeHashEqual(meta.deviceKeyHash, incomingDevHash);

  if (!pinMatches && !sameOwnerDevice) {
    return {
      ok: false,
      error: "Kode room sedang dipakai perangkat lain. Ganti kode room atau samakan password-nya.",
    };
  }

  // Same owner phone updating custom password -> immediately adopt new password
  if (sameOwnerDevice && !pinMatches) {
    meta.pinHash = incomingHash;
  }
  // Bind deviceKeyHash if room was created before v1.1
  if (!meta.deviceKeyHash && incomingDevHash) {
    meta.deviceKeyHash = incomingDevHash;
  }

  meta.lastPushAt = now;
  await store.setJSON(keys.meta, meta);
  return { ok: true, meta };
}

async function authenticateViewer(store, roomId, pin) {
  const keys = keysFor(roomId);
  const meta = await readJsonSafe(store, keys.meta);
  if (!meta || !meta.pinHash) {
    return {
      ok: false,
      status: 404,
      error: "Ruangan belum aktif. Pastikan mode Pantau Jarak Jauh di aplikasi Asepfreeafk sudah dinyalakan.",
    };
  }
  const incomingHash = hashPin(roomId, pin);
  if (!safeHashEqual(meta.pinHash, incomingHash)) {
    return {
      ok: false,
      status: 403,
      error: "Password atau PIN salah. Periksa kembali di aplikasi Asepfreeafk.",
    };
  }
  return { ok: true, meta };
}

function sanitizeNumber(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeString(v, maxLen = 120, fallback = "") {
  if (typeof v !== "string") return fallback;
  return v.slice(0, maxLen);
}

function sanitizeTelemetry(body, now) {
  return {
    deviceName: sanitizeString(body.deviceName, 64, "Perangkat Android"),
    androidVersion: sanitizeString(body.androidVersion, 24, ""),
    rootProvider: sanitizeString(body.rootProvider, 32, "Root"),
    batteryLevel: Math.max(0, Math.min(100, Math.round(sanitizeNumber(body.batteryLevel, 0)))),
    batteryTempC: Number(sanitizeNumber(body.batteryTempC, 0).toFixed(1)),
    cpuTempC: Number(sanitizeNumber(body.cpuTempC, 0).toFixed(1)),
    batteryCurrentMa: Math.round(sanitizeNumber(body.batteryCurrentMa, 0)),
    isCharging: Boolean(body.isCharging),
    chargeBypassSupported: Boolean(body.chargeBypassSupported),
    chargeBypassActive: Boolean(body.chargeBypassActive),
    chargeBypassNode: sanitizeString(body.chargeBypassNode, 96, ""),
    chargeLimitPercent: Math.max(40, Math.min(100, Math.round(sanitizeNumber(body.chargeLimitPercent, 80)))),
    screenMode: sanitizeString(body.screenMode, 32, "PANEL_OFF"),
    screenOff: Boolean(body.screenOff),
    blackFrameDetected: Boolean(body.blackFrameDetected),
    afkActive: Boolean(body.afkActive),
    afkStartedAt: sanitizeNumber(body.afkStartedAt, 0),
    targetPackage: sanitizeString(body.targetPackage, 128, ""),
    targetAppName: sanitizeString(body.targetAppName, 64, ""),
    foregroundPackage: sanitizeString(body.foregroundPackage, 128, ""),
    targetForeground: body.targetForeground !== false,
    cpuCapPercent: Math.max(10, Math.min(100, Math.round(sanitizeNumber(body.cpuCapPercent, 100)))),
    cpuCurFreqMhz: Math.round(sanitizeNumber(body.cpuCurFreqMhz, 0)),
    downscalePercent: Math.max(35, Math.min(100, Math.round(sanitizeNumber(body.downscalePercent, 100)))),
    refreshRateHz: Math.round(sanitizeNumber(body.refreshRateHz, 60)),
    memoryUsedPct: Math.max(0, Math.min(100, Math.round(sanitizeNumber(body.memoryUsedPct, 0)))),
    screenWidth: Math.round(sanitizeNumber(body.screenWidth, 1080)),
    screenHeight: Math.round(sanitizeNumber(body.screenHeight, 2400)),
    streamIntervalMs: Math.max(1500, Math.min(30000, Math.round(sanitizeNumber(body.streamIntervalMs, 3000)))),
    thermalLimitC: Number(sanitizeNumber(body.thermalLimitC, 43).toFixed(1)),
    thermalAlert: Boolean(body.thermalAlert),
    thermalAlertLevel: sanitizeString(body.thermalAlertLevel, 24, "NONE"),
    crashAlert: Boolean(body.crashAlert),
    autoRelaunchEnabled: Boolean(body.autoRelaunchEnabled),
    alerts: Array.isArray(body.alerts)
      ? body.alerts.slice(0, 8).map((a) => ({
          id: sanitizeString(a?.id, 40, ""),
          level: sanitizeString(a?.level, 16, "info"),
          message: sanitizeString(a?.message, 180, ""),
          at: sanitizeNumber(a?.at, now),
        }))
      : [],
    updatedAt: now,
  };
}

export async function handleRelayRequest(req) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const { store, storageMode } = getRelayStore();
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const now = Date.now();

  try {
    // 1. Health check
    if (req.method === "GET" && (path === "/api/health" || path === "/api")) {
      return jsonResponse({
        ok: true,
        service: "asepfreeafk-relay",
        version: "1.0.0",
        storage: storageMode,
        serverTime: now,
      });
    }

    // 2. Broadcaster pushes telemetry & polls for viewer status + pending commands
    if (req.method === "POST" && path === "/api/push/telemetry") {
      const roomId = normalizeRoomId(req.headers.get("x-room-id") || url.searchParams.get("room"));
      const pin = normalizePin(req.headers.get("x-room-pin"));
      if (!roomId || !pin) {
        return jsonResponse({ ok: false, error: "Header X-Room-Id dan X-Room-Pin wajib diisi" }, 400);
      }

      const deviceKey = req.headers.get("x-device-key") || "";
      const auth = await authenticateBroadcaster(store, roomId, pin, deviceKey, now);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, 403);
      }

      let body = {};
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ ok: false, error: "JSON telemetry tidak valid" }, 400);
      }

      const keys = keysFor(roomId);
      const telemetry = sanitizeTelemetry(body, now);

      const existingState = (await readJsonSafe(store, keys.state)) || { history: [] };
      const history = Array.isArray(existingState.history) ? existingState.history.slice(-MAX_HISTORY_POINTS) : [];
      const lastPoint = history[history.length - 1];
      if (!lastPoint || now - lastPoint.t >= 10_000) {
        history.push({
          t: now,
          batt: telemetry.batteryLevel,
          battTemp: telemetry.batteryTempC,
          cpuTemp: telemetry.cpuTempC,
        });
      }

      await store.setJSON(keys.state, {
        telemetry,
        history: history.slice(-MAX_HISTORY_POINTS),
      });

      const viewer = (await readJsonSafe(store, keys.viewer)) || {
        viewerLastSeen: 0,
        requestedSnapshot: false,
      };
      const viewerActive = now - (viewer.viewerLastSeen || 0) < VIEWER_ACTIVE_WINDOW_MS;
      const requestedSnapshot = Boolean(viewer.requestedSnapshot);

      // Pop pending commands atomically enough for single-device polling
      const queued = (await readJsonSafe(store, keys.commands)) || [];
      const validCommands = Array.isArray(queued)
        ? queued.filter((cmd) => cmd && now - (cmd.createdAt || 0) < COMMAND_TTL_MS)
        : [];
      if (queued.length > 0) {
        await store.setJSON(keys.commands, []);
      }

      return jsonResponse({
        ok: true,
        viewerActive,
        viewerLastSeen: viewer.viewerLastSeen || 0,
        requestedSnapshot,
        commands: validCommands,
        serverTime: now,
      });
    }

    // 3. Broadcaster uploads compressed JPEG/WebP screen frame
    if (req.method === "POST" && path === "/api/push/frame") {
      const roomId = normalizeRoomId(req.headers.get("x-room-id") || url.searchParams.get("room"));
      const pin = normalizePin(req.headers.get("x-room-pin"));
      if (!roomId || !pin) {
        return jsonResponse({ ok: false, error: "Header X-Room-Id dan X-Room-Pin wajib diisi" }, 400);
      }

      const deviceKey = req.headers.get("x-device-key") || "";
      const auth = await authenticateBroadcaster(store, roomId, pin, deviceKey, now);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, 403);
      }

      const contentType = req.headers.get("content-type") || "image/jpeg";
      if (!contentType.startsWith("image/")) {
        return jsonResponse({ ok: false, error: "Content-Type harus image/jpeg atau image/webp" }, 415);
      }

      const buf = await req.arrayBuffer();
      if (!buf || buf.byteLength === 0) {
        return jsonResponse({ ok: false, error: "Body frame kosong" }, 400);
      }
      if (buf.byteLength > MAX_FRAME_BYTES) {
        return jsonResponse({ ok: false, error: "Ukuran frame melebihi batas 1.5 MB" }, 413);
      }

      const keys = keysFor(roomId);
      const prevMeta = (await readJsonSafe(store, keys.frameMeta)) || { seq: 0 };
      const nextSeq = (prevMeta.seq || 0) + 1;
      const frameMeta = {
        seq: nextSeq,
        contentType: contentType.split(";")[0].trim(),
        sizeBytes: buf.byteLength,
        width: Math.round(sanitizeNumber(req.headers.get("x-frame-width"), 0)),
        height: Math.round(sanitizeNumber(req.headers.get("x-frame-height"), 0)),
        origWidth: Math.round(sanitizeNumber(req.headers.get("x-original-width"), 0)),
        origHeight: Math.round(sanitizeNumber(req.headers.get("x-original-height"), 0)),
        capturedAt: sanitizeNumber(req.headers.get("x-captured-at"), now),
        uploadedAt: now,
      };

      await store.set(keys.frame, buf, { metadata: frameMeta });
      await store.setJSON(keys.frameMeta, frameMeta);

      // Clear snapshot request flag once frame lands
      const viewer = await readJsonSafe(store, keys.viewer);
      if (viewer && viewer.requestedSnapshot) {
        viewer.requestedSnapshot = false;
        await store.setJSON(keys.viewer, viewer);
      }

      return jsonResponse({
        ok: true,
        seq: nextSeq,
        sizeBytes: buf.byteLength,
        serverTime: now,
      });
    }

    // 4. Broadcaster posts command execution acknowledgement
    if (req.method === "POST" && path === "/api/push/ack") {
      const roomId = normalizeRoomId(req.headers.get("x-room-id"));
      const pin = normalizePin(req.headers.get("x-room-pin"));
      if (!roomId || !pin) {
        return jsonResponse({ ok: false, error: "Header X-Room-Id dan X-Room-Pin wajib diisi" }, 400);
      }

      const deviceKey = req.headers.get("x-device-key") || "";
      const auth = await authenticateBroadcaster(store, roomId, pin, deviceKey, now);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, 403);
      }

      let body = {};
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ ok: false, error: "JSON ack tidak valid" }, 400);
      }

      const keys = keysFor(roomId);
      const existing = (await readJsonSafe(store, keys.acks)) || [];
      const ackEntry = {
        id: sanitizeString(body.id, 48, crypto.randomUUID()),
        type: sanitizeString(body.type, 32, "UNKNOWN"),
        ok: Boolean(body.ok),
        message: sanitizeString(body.message, 180, ""),
        executedAt: sanitizeNumber(body.executedAt, now),
      };
      const updated = [...(Array.isArray(existing) ? existing : []), ackEntry].slice(-MAX_ACK_HISTORY);
      await store.setJSON(keys.acks, updated);

      return jsonResponse({ ok: true, serverTime: now });
    }

    // 5. Viewer polls live telemetry, history, frame metadata & command ACKs
    if (req.method === "GET" && path === "/api/view/state") {
      const roomId = normalizeRoomId(url.searchParams.get("room") || req.headers.get("x-room-id"));
      const pin = normalizePin(req.headers.get("x-room-pin"));
      if (!roomId || !pin) {
        return jsonResponse({ ok: false, error: "Room ID dan PIN wajib diisi" }, 400);
      }

      const auth = await authenticateViewer(store, roomId, pin);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, auth.status);
      }

      const passive = url.searchParams.get("passive") === "1";
      const keys = keysFor(roomId);

      // Update viewer presence unless paused/passive (so phone only streams frames when actively watched!)
      const prevViewer = (await readJsonSafe(store, keys.viewer)) || {
        viewerLastSeen: 0,
        requestedSnapshot: false,
      };
      if (!passive) {
        prevViewer.viewerLastSeen = now;
        await store.setJSON(keys.viewer, prevViewer);
      }

      const [stateDoc, frameMeta, acks] = await Promise.all([
        readJsonSafe(store, keys.state),
        readJsonSafe(store, keys.frameMeta),
        readJsonSafe(store, keys.acks),
      ]);

      return jsonResponse({
        ok: true,
        roomId,
        telemetry: stateDoc?.telemetry || null,
        history: Array.isArray(stateDoc?.history) ? stateDoc.history : [],
        frameMeta: frameMeta || null,
        acks: Array.isArray(acks) ? acks : [],
        viewerActive: !passive,
        serverTime: now,
      });
    }

    // 6. Viewer fetches latest binary screen frame
    if (req.method === "GET" && path === "/api/view/frame") {
      const roomId = normalizeRoomId(url.searchParams.get("room") || req.headers.get("x-room-id"));
      const pin = normalizePin(req.headers.get("x-room-pin"));
      if (!roomId || !pin) {
        return jsonResponse({ ok: false, error: "Room ID dan PIN wajib diisi" }, 400);
      }

      const auth = await authenticateViewer(store, roomId, pin);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, auth.status);
      }

      const keys = keysFor(roomId);
      const blob = await store.getWithMetadata(keys.frame, {
        type: "arrayBuffer",
        consistency: "strong",
      });

      if (!blob || !blob.data) {
        return jsonResponse({ ok: false, error: "Belum ada tangkapan layar tersedia" }, 404);
      }

      const meta = blob.metadata || {};
      return new Response(blob.data, {
        status: 200,
        headers: corsHeaders({
          "Content-Type": String(meta.contentType || "image/jpeg"),
          "X-Frame-Seq": String(meta.seq || 0),
          "X-Captured-At": String(meta.capturedAt || 0),
          "X-Frame-Width": String(meta.width || 0),
          "X-Frame-Height": String(meta.height || 0),
        }),
      });
    }

    // 7. Viewer queues a remote control command
    if (req.method === "POST" && path === "/api/view/command") {
      const roomId = normalizeRoomId(req.headers.get("x-room-id") || url.searchParams.get("room"));
      const pin = normalizePin(req.headers.get("x-room-pin"));
      if (!roomId || !pin) {
        return jsonResponse({ ok: false, error: "Header X-Room-Id dan X-Room-Pin wajib diisi" }, 400);
      }

      const auth = await authenticateViewer(store, roomId, pin);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, auth.status);
      }

      let body = {};
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ ok: false, error: "Body JSON perintah tidak valid" }, 400);
      }

      const type = String(body.type || "").toUpperCase();
      if (!ALLOWED_COMMANDS.has(type)) {
        return jsonResponse({ ok: false, error: `Perintah tidak dikenali: ${type}` }, 400);
      }

      const cmdId = crypto.randomUUID().slice(0, 12);
      const payload = typeof body.payload === "object" && body.payload !== null ? body.payload : {};
      const cleanPayload = {};

      if (type === "TAP") {
        cleanPayload.xNorm = Math.max(0, Math.min(1, sanitizeNumber(payload.xNorm, 0.5)));
        cleanPayload.yNorm = Math.max(0, Math.min(1, sanitizeNumber(payload.yNorm, 0.5)));
      } else if (type === "SWIPE") {
        cleanPayload.x1Norm = Math.max(0, Math.min(1, sanitizeNumber(payload.x1Norm, 0.5)));
        cleanPayload.y1Norm = Math.max(0, Math.min(1, sanitizeNumber(payload.y1Norm, 0.6)));
        cleanPayload.x2Norm = Math.max(0, Math.min(1, sanitizeNumber(payload.x2Norm, 0.5)));
        cleanPayload.y2Norm = Math.max(0, Math.min(1, sanitizeNumber(payload.y2Norm, 0.3)));
        cleanPayload.durationMs = Math.max(80, Math.min(1200, Math.round(sanitizeNumber(payload.durationMs, 260))));
      } else if (type === "KEYEVENT") {
        const allowedKeys = new Set([3, 4, 24, 25, 26, 82, 187]);
        const code = Math.round(sanitizeNumber(payload.keyCode, 4));
        cleanPayload.keyCode = allowedKeys.has(code) ? code : 4;
      } else if (type === "SET_SCREEN_MODE") {
        const allowedModes = new Set(["PANEL_OFF", "BACKLIGHT_ZERO", "OLED_CURTAIN"]);
        const mode = String(payload.mode || "BACKLIGHT_ZERO").toUpperCase();
        cleanPayload.mode = allowedModes.has(mode) ? mode : "BACKLIGHT_ZERO";
      } else if (type === "TOGGLE_BYPASS") {
        cleanPayload.enabled = Boolean(payload.enabled);
      }

      const keys = keysFor(roomId);
      const existing = (await readJsonSafe(store, keys.commands)) || [];
      const fresh = (Array.isArray(existing) ? existing : []).filter(
        (c) => c && now - (c.createdAt || 0) < COMMAND_TTL_MS
      );

      const newCmd = {
        id: cmdId,
        type,
        payload: cleanPayload,
        createdAt: now,
      };
      fresh.push(newCmd);
      await store.setJSON(keys.commands, fresh.slice(-MAX_PENDING_COMMANDS));

      // Flag snapshot request immediately for snappy capture
      if (type === "SNAPSHOT") {
        const viewer = (await readJsonSafe(store, keys.viewer)) || { viewerLastSeen: now };
        viewer.requestedSnapshot = true;
        viewer.viewerLastSeen = now;
        await store.setJSON(keys.viewer, viewer);
      }

      return jsonResponse({
        ok: true,
        queued: newCmd,
        serverTime: now,
      });
    }

    return jsonResponse({ ok: false, error: `Endpoint tidak ditemukan: ${req.method} ${path}` }, 404);
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: "Terjadi kesalahan pada relay server",
        detail: err instanceof Error ? err.message : String(err),
      },
      500
    );
  }
}

export default async function handler(req, _context) {
  return handleRelayRequest(req);
}

export const config = {
  path: "/api/*",
};
