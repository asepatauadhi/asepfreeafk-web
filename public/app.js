const STORAGE_KEY = "asepfreeafk_session_v1";

const state = {
  room: "",
  pin: "",
  connected: false,
  liveStreaming: true,
  tapMode: false,
  soundEnabled: true,
  lastFrameSeq: 0,
  frameObjectUrl: null,
  latestTelemetry: null,
  history: [],
  acks: [],
  pollTimer: null,
  uptimeTimer: null,
  lastAlertSignature: "",
  inFlightState: false,
  inFlightFrame: false,
};

const els = {
  connBadge: document.getElementById("connBadge"),
  connLabel: document.getElementById("connLabel"),
  btnSoundToggle: document.getElementById("btnSoundToggle"),
  iconSoundOn: document.getElementById("iconSoundOn"),
  iconSoundOff: document.getElementById("iconSoundOff"),
  btnDisconnect: document.getElementById("btnDisconnect"),

  connectView: document.getElementById("connectView"),
  connectForm: document.getElementById("connectForm"),
  inputRoom: document.getElementById("inputRoom"),
  inputPin: document.getElementById("inputPin"),
  connectError: document.getElementById("connectError"),
  btnConnect: document.getElementById("btnConnect"),
  relayOriginLabel: document.getElementById("relayOriginLabel"),

  monitorView: document.getElementById("monitorView"),
  alertContainer: document.getElementById("alertContainer"),
  deviceNameLabel: document.getElementById("deviceNameLabel"),
  roomTag: document.getElementById("roomTag"),
  targetGameLabel: document.getElementById("targetGameLabel"),
  uptimeLabel: document.getElementById("uptimeLabel"),
  lastSeenLabel: document.getElementById("lastSeenLabel"),
  screenStateTag: document.getElementById("screenStateTag"),
  bypassStateTag: document.getElementById("bypassStateTag"),

  frameMetaLabel: document.getElementById("frameMetaLabel"),
  btnLiveToggle: document.getElementById("btnLiveToggle"),
  liveToggleText: document.getElementById("liveToggleText"),
  btnSnapshot: document.getElementById("btnSnapshot"),
  btnTapMode: document.getElementById("btnTapMode"),
  btnFullscreen: document.getElementById("btnFullscreen"),
  blackFrameHint: document.getElementById("blackFrameHint"),
  btnSwitchBacklight: document.getElementById("btnSwitchBacklight"),
  screenStage: document.getElementById("screenStage"),
  screenEmpty: document.getElementById("screenEmpty"),
  screenEmptyText: document.getElementById("screenEmptyText"),
  liveFrameImg: document.getElementById("liveFrameImg"),
  tapOverlay: document.getElementById("tapOverlay"),
  tapHelperLabel: document.getElementById("tapHelperLabel"),
  btnSwipeUp: document.getElementById("btnSwipeUp"),

  valBattTemp: document.getElementById("valBattTemp"),
  subBattTemp: document.getElementById("subBattTemp"),
  valCpuTemp: document.getElementById("valCpuTemp"),
  subCpuCap: document.getElementById("subCpuCap"),
  valBattery: document.getElementById("valBattery"),
  subBattery: document.getElementById("subBattery"),
  valGraphics: document.getElementById("valGraphics"),
  subMemory: document.getElementById("subMemory"),

  btnCmdScreenOff: document.getElementById("btnCmdScreenOff"),
  btnCmdScreenOn: document.getElementById("btnCmdScreenOn"),
  btnCmdBypass: document.getElementById("btnCmdBypass"),
  labelCmdBypass: document.getElementById("labelCmdBypass"),
  btnCmdCool: document.getElementById("btnCmdCool"),
  btnCmdRelaunch: document.getElementById("btnCmdRelaunch"),
  btnCmdStopAfk: document.getElementById("btnCmdStopAfk"),

  telemetryChart: document.getElementById("telemetryChart"),
  eventLogList: document.getElementById("eventLogList"),
  ackCountLabel: document.getElementById("ackCountLabel"),

  confirmModal: document.getElementById("confirmModal"),
  btnConfirmCancel: document.getElementById("btnConfirmCancel"),
  btnConfirmOk: document.getElementById("btnConfirmOk"),

  toastBar: document.getElementById("toastBar"),
};

let toastTimer = null;
function showToast(msg) {
  els.toastBar.textContent = msg;
  els.toastBar.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toastBar.classList.add("hidden");
  }, 3200);
}

function playAlertChime() {
  if (!state.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    osc.frequency.setValueAtTime(587, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.36);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Ignore autoplay restriction before user interaction
  }
}

function setConnStatus(kind, label) {
  els.connBadge.classList.remove("status-idle", "status-online", "status-stale", "status-offline");
  els.connBadge.classList.add(`status-${kind}`);
  els.connLabel.textContent = label;
}

function formatDuration(ms) {
  if (!ms || ms < 0) return "00:00:00";
  const totalSec = Math.floor(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function formatClock(ts) {
  if (!ts) return "--:--";
  const d = new Date(ts);
  return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatAgo(ts, serverTime) {
  if (!ts) return "belum ada data";
  const diffSec = Math.max(0, Math.round(((serverTime || Date.now()) - ts) / 1000));
  if (diffSec < 3) return "baru saja";
  if (diffSec < 60) return `${diffSec} detik lalu`;
  const min = Math.floor(diffSec / 60);
  return `${min} menit lalu`;
}

function formatScreenMode(mode) {
  switch (mode) {
    case "PANEL_OFF":
      return "Panel Off";
    case "BACKLIGHT_ZERO":
      return "Backlight 0";
    case "OLED_CURTAIN":
      return "Tirai OLED";
    default:
      return mode || "Standar";
  }
}

async function apiFetchState(passive = false) {
  const q = new URLSearchParams({
    room: state.room,
    passive: passive ? "1" : "0",
  });
  const res = await fetch(`/api/view/state?${q.toString()}`, {
    method: "GET",
    headers: { "X-Room-Pin": state.pin },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Gagal mengambil status (${res.status})`);
  }
  return data;
}

async function apiFetchFrame(seq) {
  if (state.inFlightFrame) return;
  state.inFlightFrame = true;
  try {
    const q = new URLSearchParams({ room: state.room, seq: String(seq) });
    const res = await fetch(`/api/view/frame?${q.toString()}`, {
      method: "GET",
      headers: { "X-Room-Pin": state.pin },
      cache: "no-store",
    });
    if (!res.ok) return;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return;

    const nextUrl = URL.createObjectURL(blob);
    const prevUrl = state.frameObjectUrl;
    state.frameObjectUrl = nextUrl;

    els.liveFrameImg.src = nextUrl;
    els.liveFrameImg.classList.remove("hidden");
    els.screenEmpty.classList.add("hidden");
    state.lastFrameSeq = seq;

    if (prevUrl) {
      setTimeout(() => URL.revokeObjectURL(prevUrl), 500);
    }
  } finally {
    state.inFlightFrame = false;
  }
}

async function sendCommand(type, payload = {}) {
  if (!state.connected) return;
  try {
    const res = await fetch("/api/view/command", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Room-Id": state.room,
        "X-Room-Pin": state.pin,
      },
      body: JSON.stringify({ type, payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "Perintah ditolak server");
    }
    const labelMap = {
      SNAPSHOT: "Permintaan tangkapan layar dikirim",
      SCREEN_OFF: "Perintah matikan layar dikirim",
      SCREEN_ON: "Perintah nyalakan layar dikirim",
      SET_SCREEN_MODE: "Perintah ubah mode layar dikirim",
      TAP: "Sentuhan layar dikirim ke perangkat",
      SWIPE: "Geser layar dikirim ke perangkat",
      KEYEVENT: "Tombol navigasi dikirim",
      TOGGLE_BYPASS: "Perintah charging bypass dikirim",
      THERMAL_COOLDOWN: "Mode pendinginan ekstrem dikirim",
      RELAUNCH_GAME: "Perintah buka ulang game dikirim",
      STOP_AFK: "Perintah hentikan AFK dikirim",
    };
    showToast(labelMap[type] || `Perintah ${type} dikirim`);
    schedulePoll(1200);
  } catch (err) {
    showToast(err.message || "Gagal mengirim perintah");
  }
}

function renderAlerts(t) {
  const items = [];
  if (t.thermalAlert) {
    items.push({
      level: t.thermalAlertLevel === "CRITICAL" ? "danger" : "warn",
      text: `Peringatan suhu tinggi: baterai ${t.batteryTempC.toFixed(1)}°C (batas ${t.thermalLimitC.toFixed(0)}°C). Pendinginan otomatis aktif.`,
    });
  }
  if (t.crashAlert || (t.afkActive && t.targetPackage && !t.targetForeground)) {
    const name = t.targetAppName || t.targetPackage;
    items.push({
      level: "danger",
      text: `Game target (${name}) terdeteksi tidak lagi di layar depan. Periksa layar atau tekan Buka Ulang Game.`,
    });
  }
  if (t.batteryLevel > 0 && t.batteryLevel <= 15 && !t.isCharging) {
    items.push({
      level: "danger",
      text: `Baterai kritis tersisa ${t.batteryLevel}% dan pengisi daya tidak terpasang.`,
    });
  }

  const sig = items.map((x) => x.text).join("|");
  if (sig && sig !== state.lastAlertSignature) {
    playAlertChime();
  }
  state.lastAlertSignature = sig;

  if (items.length === 0) {
    els.alertContainer.classList.add("hidden");
    els.alertContainer.innerHTML = "";
    return;
  }

  els.alertContainer.classList.remove("hidden");
  els.alertContainer.innerHTML = "";
  for (const item of items) {
    const div = document.createElement("div");
    div.className = `alert-item ${item.level === "danger" ? "alert-danger" : ""}`;
    div.textContent = item.text;
    els.alertContainer.appendChild(div);
  }
}

function renderTelemetry(data) {
  const t = data.telemetry;
  const serverTime = data.serverTime || Date.now();
  state.latestTelemetry = t;
  state.history = Array.isArray(data.history) ? data.history : [];
  state.acks = Array.isArray(data.acks) ? data.acks : [];

  if (!t) {
    setConnStatus("stale", "Menunggu HP");
    els.deviceNameLabel.textContent = "Menunggu telemetri pertama";
    return;
  }

  const ageMs = Math.max(0, serverTime - (t.updatedAt || 0));
  if (ageMs < 35_000) {
    setConnStatus("online", t.afkActive ? "AFK Aktif" : "Terhubung");
  } else if (ageMs < 90_000) {
    setConnStatus("stale", "Sinyal lambat");
  } else {
    setConnStatus("offline", "HP Offline");
  }

  els.deviceNameLabel.textContent = t.deviceName || "Perangkat Android";
  els.roomTag.textContent = state.room;

  if (t.targetAppName || t.targetPackage) {
    const fgText = t.targetForeground ? "Aktif di layar" : "Keluar dari layar";
    els.targetGameLabel.textContent = `${t.targetAppName || t.targetPackage} · ${fgText}`;
  } else {
    els.targetGameLabel.textContent = "Semua layar (tanpa kunci game)";
  }

  els.lastSeenLabel.textContent = `Ping ${formatAgo(t.updatedAt, serverTime)}`;
  updateUptimeDisplay();

  // Chips
  els.screenStateTag.textContent = t.screenOff
    ? `Layar Mati (${formatScreenMode(t.screenMode)})`
    : "Layar Menyala";
  els.screenStateTag.className = `state-chip ${t.screenOff ? "chip-good" : ""}`;

  if (t.chargeBypassActive) {
    els.bypassStateTag.textContent = `Bypass Cas Aktif (${t.chargeLimitPercent}%)`;
    els.bypassStateTag.className = "state-chip chip-good";
    els.labelCmdBypass.textContent = "Lanjutkan Cas Normal";
  } else if (t.chargeBypassSupported) {
    els.bypassStateTag.textContent = `Bypass Siaga (Batas ${t.chargeLimitPercent}%)`;
    els.bypassStateTag.className = "state-chip";
    els.labelCmdBypass.textContent = "Aktifkan Bypass Cas";
  } else {
    els.bypassStateTag.textContent = "Bypass Tidak Didukung Kernel";
    els.bypassStateTag.className = "state-chip";
    els.labelCmdBypass.textContent = "Coba Bypass Cas";
  }

  // Black frame helper
  if (t.blackFrameDetected && t.screenOff && t.screenMode === "PANEL_OFF") {
    els.blackFrameHint.classList.remove("hidden");
  } else {
    els.blackFrameHint.classList.add("hidden");
  }

  // Stats
  els.valBattTemp.textContent = `${t.batteryTempC.toFixed(1)}°C`;
  els.valBattTemp.className = "stat-value tabular " + (
    t.batteryTempC >= t.thermalLimitC ? "temp-danger" :
    t.batteryTempC >= t.thermalLimitC - 4 ? "temp-warn" : "temp-good"
  );
  els.subBattTemp.textContent = `Batas aman ${t.thermalLimitC.toFixed(0)}°C`;

  els.valCpuTemp.textContent = t.cpuTempC > 0 ? `${t.cpuTempC.toFixed(1)}°C` : "N/A";
  els.subCpuCap.textContent = t.cpuCurFreqMhz > 0
    ? `Batas ${t.cpuCapPercent}% · ${t.cpuCurFreqMhz} MHz`
    : `Batas CPU ${t.cpuCapPercent}%`;

  els.valBattery.textContent = `${t.batteryLevel}%`;
  const chargeText = t.chargeBypassActive
    ? "Bypass aktif (cas ditahan)"
    : t.isCharging
      ? "Sedang mengisi daya"
      : "Menggunakan baterai";
  els.subBattery.textContent = t.batteryCurrentMa !== 0
    ? `${chargeText} · ${t.batteryCurrentMa} mA`
    : chargeText;

  els.valGraphics.textContent = `${t.downscalePercent}% · ${t.refreshRateHz}Hz`;
  els.subMemory.textContent = `RAM terpakai ${t.memoryUsedPct}%`;

  // Frame meta
  if (data.frameMeta && data.frameMeta.seq) {
    const kb = Math.round((data.frameMeta.sizeBytes || 0) / 1024);
    const dims = data.frameMeta.width && data.frameMeta.height
      ? `${data.frameMeta.width}×${data.frameMeta.height}`
      : "";
    els.frameMetaLabel.textContent = `Frame #${data.frameMeta.seq} · ${formatAgo(data.frameMeta.uploadedAt, serverTime)}${dims ? ` · ${dims}` : ""} · ${kb} KB`;

    if (data.frameMeta.seq !== state.lastFrameSeq) {
      apiFetchFrame(data.frameMeta.seq);
    }
  } else if (!state.liveStreaming) {
    els.frameMetaLabel.textContent = "Stream dijeda untuk hemat baterai HP";
  } else {
    els.frameMetaLabel.textContent = "Menunggu frame pertama dari perangkat...";
  }

  renderAlerts(t);
  renderChart(state.history);
  renderLogs(state.acks, t.alerts || []);
}

function updateUptimeDisplay() {
  const t = state.latestTelemetry;
  if (!t || !t.afkActive || !t.afkStartedAt) {
    els.uptimeLabel.textContent = "AFK Siaga";
    return;
  }
  els.uptimeLabel.textContent = `AFK ${formatDuration(Date.now() - t.afkStartedAt)}`;
}

function renderLogs(acks, alerts) {
  const merged = [];
  for (const a of acks) {
    merged.push({
      at: a.executedAt || 0,
      text: `${a.type}: ${a.message || (a.ok ? "Berhasil" : "Gagal")}`,
      isErr: !a.ok,
    });
  }
  for (const al of alerts) {
    merged.push({
      at: al.at || 0,
      text: al.message,
      isErr: al.level === "danger" || al.level === "warn",
    });
  }
  merged.sort((a, b) => b.at - a.at);
  const top = merged.slice(0, 15);

  els.ackCountLabel.textContent = `${top.length} peristiwa`;
  els.eventLogList.innerHTML = "";
  if (top.length === 0) {
    const li = document.createElement("li");
    li.className = "event-empty";
    li.textContent = "Belum ada perintah atau peringatan tercatat.";
    els.eventLogList.appendChild(li);
    return;
  }

  for (const item of top) {
    const li = document.createElement("li");
    li.className = "event-item";
    const spanMsg = document.createElement("span");
    spanMsg.className = `event-msg ${item.isErr ? "event-err" : ""}`;
    spanMsg.textContent = item.text;
    const spanTime = document.createElement("span");
    spanTime.className = "event-time tabular";
    spanTime.textContent = formatClock(item.at);
    li.append(spanMsg, spanTime);
    els.eventLogList.appendChild(li);
  }
}

function renderChart(history) {
  const canvas = els.telemetryChart;
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(240, Math.floor(rect.width));
  const h = 160;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const pad = { top: 14, right: 12, bottom: 22, left: 34 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  // Grid lines
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  ctx.font = "11px 'JetBrains Mono', monospace";
  ctx.fillStyle = "#667080";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  const yMarks = [0, 25, 50, 75, 100];
  for (const val of yMarks) {
    const y = pad.top + plotH - (val / 100) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(String(val), pad.left - 6, y);
  }

  if (!history || history.length < 2) {
    ctx.fillStyle = "#667080";
    ctx.textAlign = "center";
    ctx.fillText("Mengumpulkan data tren suhu & baterai...", pad.left + plotW / 2, pad.top + plotH / 2);
    return;
  }

  const drawSeries = (getter, minV, maxV, color) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    history.forEach((pt, idx) => {
      const x = pad.left + (idx / (history.length - 1)) * plotW;
      const clamped = Math.max(minV, Math.min(maxV, getter(pt)));
      const y = pad.top + plotH - ((clamped - minV) / (maxV - minV)) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };

  // Battery 0..100%
  drawSeries((p) => Number(p.batt || 0), 0, 100, "#22c55e");
  // Battery Temp mapped visually onto 0..60°C scale for crisp readability (shown in amber)
  drawSeries((p) => Number(p.battTemp || 0), 15, 65, "#f59e0b");

  // X timestamps
  ctx.fillStyle = "#667080";
  ctx.textAlign = "left";
  ctx.fillText(formatClock(history[0].t), pad.left, h - 8);
  ctx.textAlign = "right";
  ctx.fillText(formatClock(history[history.length - 1].t), w - pad.right, h - 8);
}

function schedulePoll(delayMs) {
  clearTimeout(state.pollTimer);
  if (!state.connected) return;
  const fallback = state.liveStreaming ? 3000 : 8000;
  state.pollTimer = setTimeout(runPollTick, delayMs ?? fallback);
}

async function runPollTick() {
  if (!state.connected) return;
  if (document.visibilityState === "hidden") {
    schedulePoll(10_000);
    return;
  }
  if (state.inFlightState) {
    schedulePoll(2000);
    return;
  }
  state.inFlightState = true;
  try {
    const data = await apiFetchState(!state.liveStreaming);
    renderTelemetry(data);
  } catch (err) {
    setConnStatus("offline", "Gagal tersambung");
  } finally {
    state.inFlightState = false;
    schedulePoll();
  }
}

async function connectSession(room, pin, silent = false) {
  const cleanRoom = room.trim().toUpperCase();
  const cleanPin = pin.trim();
  els.connectError.classList.add("hidden");

  if (cleanRoom.length < 4 || cleanPin.length < 4) {
    els.connectError.textContent = "Kode ruangan dan PIN minimal 4 karakter.";
    els.connectError.classList.remove("hidden");
    return;
  }

  els.btnConnect.disabled = true;
  state.room = cleanRoom;
  state.pin = cleanPin;

  try {
    const data = await apiFetchState(false);
    state.connected = true;
    state.lastFrameSeq = 0;

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ room: cleanRoom, pin: cleanPin }));
    } catch {
      // Ignore storage quota errors
    }

    els.connectView.classList.add("hidden");
    els.monitorView.classList.remove("hidden");
    els.btnDisconnect.classList.remove("hidden");
    renderTelemetry(data);

    clearInterval(state.uptimeTimer);
    state.uptimeTimer = setInterval(updateUptimeDisplay, 1000);
    schedulePoll(2500);
    if (!silent) showToast(`Terhubung ke ruangan ${cleanRoom}`);
  } catch (err) {
    state.connected = false;
    els.connectError.textContent = err.message || "Tidak dapat terhubung ke ruangan.";
    els.connectError.classList.remove("hidden");
    setConnStatus("idle", "Belum terhubung");
  } finally {
    els.btnConnect.disabled = false;
  }
}

function disconnectSession() {
  state.connected = false;
  clearTimeout(state.pollTimer);
  clearInterval(state.uptimeTimer);
  state.lastFrameSeq = 0;
  state.latestTelemetry = null;
  if (state.frameObjectUrl) {
    URL.revokeObjectURL(state.frameObjectUrl);
    state.frameObjectUrl = null;
  }
  els.liveFrameImg.src = "";
  els.liveFrameImg.classList.add("hidden");
  els.screenEmpty.classList.remove("hidden");
  els.monitorView.classList.add("hidden");
  els.connectView.classList.remove("hidden");
  els.btnDisconnect.classList.add("hidden");
  setConnStatus("idle", "Belum terhubung");
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  if (window.location.hash) {
    history.replaceState(null, "", window.location.pathname);
  }
}

function handleScreenTap(event) {
  if (!state.tapMode || !state.connected) return;
  if (els.liveFrameImg.classList.contains("hidden")) return;

  const imgRect = els.liveFrameImg.getBoundingClientRect();
  if (imgRect.width <= 0 || imgRect.height <= 0) return;

  const clickX = event.clientX - imgRect.left;
  const clickY = event.clientY - imgRect.top;
  if (clickX < 0 || clickY < 0 || clickX > imgRect.width || clickY > imgRect.height) return;

  const xNorm = Number((clickX / imgRect.width).toFixed(4));
  const yNorm = Number((clickY / imgRect.height).toFixed(4));

  // Visual marker relative to stage
  const stageRect = els.screenStage.getBoundingClientRect();
  const marker = document.createElement("div");
  marker.className = "tap-marker";
  marker.style.left = `${event.clientX - stageRect.left}px`;
  marker.style.top = `${event.clientY - stageRect.top}px`;
  els.tapOverlay.classList.remove("hidden");
  els.tapOverlay.appendChild(marker);
  requestAnimationFrame(() => marker.classList.add("expand"));
  setTimeout(() => marker.remove(), 420);

  sendCommand("TAP", { xNorm, yNorm });
}

function wireEvents() {
  els.relayOriginLabel.textContent = window.location.origin;

  els.connectForm.addEventListener("submit", (e) => {
    e.preventDefault();
    connectSession(els.inputRoom.value, els.inputPin.value);
  });

  els.btnDisconnect.addEventListener("click", disconnectSession);

  els.btnSoundToggle.addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    els.btnSoundToggle.setAttribute("aria-pressed", String(state.soundEnabled));
    els.iconSoundOn.classList.toggle("hidden", !state.soundEnabled);
    els.iconSoundOff.classList.toggle("hidden", state.soundEnabled);
    showToast(state.soundEnabled ? "Suara peringatan aktif" : "Suara peringatan dibisukan");
  });

  els.btnLiveToggle.addEventListener("click", () => {
    state.liveStreaming = !state.liveStreaming;
    els.btnLiveToggle.classList.toggle("active", state.liveStreaming);
    els.btnLiveToggle.setAttribute("aria-pressed", String(state.liveStreaming));
    els.liveToggleText.textContent = state.liveStreaming ? "Live aktif" : "Live dijeda";
    showToast(state.liveStreaming ? "Stream layar dilanjutkan" : "Stream layar dijeda (hemat baterai HP)");
    schedulePoll(300);
  });

  els.btnSnapshot.addEventListener("click", () => sendCommand("SNAPSHOT"));

  els.btnTapMode.addEventListener("click", () => {
    state.tapMode = !state.tapMode;
    els.btnTapMode.classList.toggle("tap-active", state.tapMode);
    els.btnTapMode.setAttribute("aria-pressed", String(state.tapMode));
    els.screenStage.classList.toggle("tap-ready", state.tapMode);
    els.tapHelperLabel.textContent = state.tapMode
      ? "Mode sentuh aktif: klik titik mana saja pada gambar layar untuk mengetuk HP."
      : "Aktifkan \"Sentuh layar\" lalu klik titik mana saja pada gambar untuk mengirim tap root ke HP.";
  });

  els.screenStage.addEventListener("click", handleScreenTap);

  els.btnFullscreen.addEventListener("click", () => {
    if (!document.fullscreenElement) {
      els.screenStage.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  els.btnSwitchBacklight.addEventListener("click", () => {
    sendCommand("SET_SCREEN_MODE", { mode: "BACKLIGHT_ZERO" });
  });

  document.querySelectorAll(".btn-key[data-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sendCommand("KEYEVENT", { keyCode: Number(btn.dataset.key) });
    });
  });

  els.btnSwipeUp.addEventListener("click", () => {
    sendCommand("SWIPE", { x1Norm: 0.5, y1Norm: 0.65, x2Norm: 0.5, y2Norm: 0.35, durationMs: 260 });
  });

  els.btnCmdScreenOff.addEventListener("click", () => sendCommand("SCREEN_OFF"));
  els.btnCmdScreenOn.addEventListener("click", () => sendCommand("SCREEN_ON"));
  els.btnCmdBypass.addEventListener("click", () => {
    const nextEnabled = !(state.latestTelemetry && state.latestTelemetry.chargeBypassActive);
    sendCommand("TOGGLE_BYPASS", { enabled: nextEnabled });
  });
  els.btnCmdCool.addEventListener("click", () => sendCommand("THERMAL_COOLDOWN"));
  els.btnCmdRelaunch.addEventListener("click", () => sendCommand("RELAUNCH_GAME"));

  els.btnCmdStopAfk.addEventListener("click", () => {
    els.confirmModal.classList.remove("hidden");
  });
  els.btnConfirmCancel.addEventListener("click", () => {
    els.confirmModal.classList.add("hidden");
  });
  els.btnConfirmOk.addEventListener("click", () => {
    els.confirmModal.classList.add("hidden");
    sendCommand("STOP_AFK");
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.connected) {
      schedulePoll(200);
    }
  });

  window.addEventListener("resize", () => {
    if (state.connected && state.history.length > 0) {
      renderChart(state.history);
    }
  });
}

function bootstrapSession() {
  // 1. Check URL hash: #room=AFK-1234&pin=882910
  if (window.location.hash && window.location.hash.length > 1) {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const room = params.get("room");
    const pin = params.get("pin");
    if (room) els.inputRoom.value = room.toUpperCase();
    if (pin) els.inputPin.value = pin;
    if (room && pin) {
      connectSession(room, pin, true);
      return;
    }
  }

  // 2. Check saved session
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved && saved.room && saved.pin) {
      els.inputRoom.value = saved.room;
      els.inputPin.value = saved.pin;
      connectSession(saved.room, saved.pin, true);
    }
  } catch {
    // Ignore invalid JSON
  }
}

wireEvents();
bootstrapSession();
