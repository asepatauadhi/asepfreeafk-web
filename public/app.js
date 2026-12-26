const STORAGE_KEY = "asepfreeafk_session_v1";

const state = {
  room: "",
  pin: "",
  connected: false,
  liveStreaming: true,
  tapMode: false,
  soundEnabled: true,
  detailsOpen: false,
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
  btnTogglePw: document.getElementById("btnTogglePw"),
  iconEyeOpen: document.getElementById("iconEyeOpen"),
  iconEyeClosed: document.getElementById("iconEyeClosed"),
  connectError: document.getElementById("connectError"),
  btnConnect: document.getElementById("btnConnect"),
  relayOriginLabel: document.getElementById("relayOriginLabel"),

  monitorView: document.getElementById("monitorView"),
  alertContainer: document.getElementById("alertContainer"),
  deviceNameLabel: document.getElementById("deviceNameLabel"),
  deviceSubLabel: document.getElementById("deviceSubLabel"),
  roomTag: document.getElementById("roomTag"),

  valBattTemp: document.getElementById("valBattTemp"),
  badgeTemp: document.getElementById("badgeTemp"),
  valBattery: document.getElementById("valBattery"),
  badgeBattery: document.getElementById("badgeBattery"),
  valScreenStatus: document.getElementById("valScreenStatus"),
  uptimeLabel: document.getElementById("uptimeLabel"),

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
  liveFrameImg: document.getElementById("liveFrameImg"),
  tapOverlay: document.getElementById("tapOverlay"),
  tapHelperLabel: document.getElementById("tapHelperLabel"),

  btnCmdToggleScreen: document.getElementById("btnCmdToggleScreen"),
  labelToggleScreen: document.getElementById("labelToggleScreen"),
  subToggleScreen: document.getElementById("subToggleScreen"),
  btnCmdBypass: document.getElementById("btnCmdBypass"),
  labelCmdBypass: document.getElementById("labelCmdBypass"),
  subCmdBypass: document.getElementById("subCmdBypass"),
  btnCmdRelaunch: document.getElementById("btnCmdRelaunch"),
  btnCmdStopAfk: document.getElementById("btnCmdStopAfk"),

  btnToggleDetails: document.getElementById("btnToggleDetails"),
  chevronDetails: document.getElementById("chevronDetails"),
  detailsBody: document.getElementById("detailsBody"),
  btnSwipeUp: document.getElementById("btnSwipeUp"),
  btnCmdCool: document.getElementById("btnCmdCool"),
  valCpuTemp: document.getElementById("valCpuTemp"),
  valGraphics: document.getElementById("valGraphics"),
  valMemory: document.getElementById("valMemory"),
  telemetryChart: document.getElementById("telemetryChart"),
  eventLogList: document.getElementById("eventLogList"),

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
  toastTimer = setTimeout(() => els.toastBar.classList.add("hidden"), 2800);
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
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Ignore autoplay blocks
  }
}

function setConnStatus(kind, label) {
  els.connBadge.classList.remove("status-idle", "status-online", "status-stale", "status-offline");
  els.connBadge.classList.add(`status-${kind}`);
  els.connLabel.textContent = label;
}

function formatDuration(ms) {
  if (!ms || ms < 0) return "00:00:00";
  const sec = Math.floor(ms / 1000);
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function formatClock(ts) {
  if (!ts) return "--:--";
  return new Date(ts).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatAgo(ts, serverTime) {
  if (!ts) return "belum ada data";
  const diff = Math.max(0, Math.round(((serverTime || Date.now()) - ts) / 1000));
  if (diff < 3) return "baru saja";
  if (diff < 60) return `${diff} dtk lalu`;
  return `${Math.floor(diff / 60)} mnt lalu`;
}

async function apiFetchState(passive = false) {
  const q = new URLSearchParams({ room: state.room, passive: passive ? "1" : "0" });
  const res = await fetch(`/api/view/state?${q.toString()}`, {
    method: "GET",
    headers: { "X-Room-Pin": state.pin },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Gagal tersambung (${res.status})`);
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

    if (prevUrl) setTimeout(() => URL.revokeObjectURL(prevUrl), 500);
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
    if (!res.ok || !data.ok) throw new Error(data.error || "Perintah gagal");

    const msgMap = {
      SNAPSHOT: "Mengambil foto layar terbaru...",
      SCREEN_OFF: "Mematikan layar HP...",
      SCREEN_ON: "Menyalakan layar HP...",
      SET_SCREEN_MODE: "Mengganti mode layar...",
      TAP: "Sentuhan dikirim ke layar HP",
      SWIPE: "Layar digeser",
      KEYEVENT: "Tombol dikirim ke HP",
      TOGGLE_BYPASS: "Mengatur bypass cas...",
      THERMAL_COOLDOWN: "Pendinginan ekstrem diaktifkan",
      RELAUNCH_GAME: "Membuka ulang game...",
      STOP_AFK: "Menghentikan sesi AFK...",
    };
    showToast(msgMap[type] || "Perintah dikirim");
    schedulePoll(1200);
  } catch (err) {
    showToast(err.message || "Gagal mengirim perintah");
  }
}

function renderAlerts(t) {
  const alerts = [];
  if (t.thermalAlert) {
    alerts.push({
      danger: t.thermalAlertLevel === "CRITICAL",
      text: `HP mulai panas (${t.batteryTempC.toFixed(1)}°C). Pendingin otomatis sudah aktif.`,
    });
  }
  if (t.crashAlert || (t.afkActive && t.targetPackage && !t.targetForeground)) {
    alerts.push({
      danger: true,
      text: `Game ${t.targetAppName || t.targetPackage} terdeteksi keluar. Tekan Buka Ulang Game.`,
    });
  }
  if (t.batteryLevel > 0 && t.batteryLevel <= 15 && !t.isCharging) {
    alerts.push({
      danger: true,
      text: `Baterai tinggal ${t.batteryLevel}% dan tidak sedang dicas.`,
    });
  }

  const sig = alerts.map((a) => a.text).join("|");
  if (sig && sig !== state.lastAlertSignature) playAlertChime();
  state.lastAlertSignature = sig;

  if (alerts.length === 0) {
    els.alertContainer.classList.add("hidden");
    els.alertContainer.innerHTML = "";
    return;
  }

  els.alertContainer.classList.remove("hidden");
  els.alertContainer.innerHTML = "";
  for (const a of alerts) {
    const div = document.createElement("div");
    div.className = `alert-item ${a.danger ? "alert-danger" : ""}`;
    div.textContent = a.text;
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
    els.deviceNameLabel.textContent = "Menunggu HP AFK";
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

  els.deviceNameLabel.textContent = t.deviceName || "HP Android";
  els.roomTag.textContent = state.room;
  const gameName = t.targetAppName || t.targetPackage || "Semua layar";
  els.deviceSubLabel.textContent = `${gameName} · Update ${formatAgo(t.updatedAt, serverTime)}`;

  // 1. Temp tile
  els.valBattTemp.textContent = `${t.batteryTempC.toFixed(1)}°C`;
  if (t.batteryTempC >= t.thermalLimitC) {
    els.badgeTemp.textContent = "Panas";
    els.badgeTemp.className = "health-badge danger";
  } else if (t.batteryTempC >= t.thermalLimitC - 4) {
    els.badgeTemp.textContent = "Hangat";
    els.badgeTemp.className = "health-badge warn";
  } else {
    els.badgeTemp.textContent = "Adem";
    els.badgeTemp.className = "health-badge good";
  }

  // 2. Battery tile
  els.valBattery.textContent = `${t.batteryLevel}%`;
  if (t.chargeBypassActive) {
    els.badgeBattery.textContent = "Cas Ditahan";
    els.badgeBattery.className = "health-badge good";
  } else if (t.isCharging) {
    els.badgeBattery.textContent = "Mengisi";
    els.badgeBattery.className = "health-badge";
  } else if (t.batteryLevel <= 20) {
    els.badgeBattery.textContent = "Rendah";
    els.badgeBattery.className = "health-badge danger";
  } else {
    els.badgeBattery.textContent = "Baterai";
    els.badgeBattery.className = "health-badge";
  }

  // 3. Screen & uptime tile
  els.valScreenStatus.textContent = t.screenOff ? "Mati" : "Nyala";
  updateUptimeDisplay();

  // Smart Screen Toggle button
  if (t.screenOff) {
    els.labelToggleScreen.textContent = "Nyalakan Layar";
    els.subToggleScreen.textContent = "Layar sedang mati aman";
  } else {
    els.labelToggleScreen.textContent = "Matikan Layar";
    els.subToggleScreen.textContent = "Gelapkan layar HP biar dingin";
  }

  // Smart Bypass button
  if (t.chargeBypassActive) {
    els.labelCmdBypass.textContent = "Lanjutkan Cas Normal";
    els.subCmdBypass.textContent = `Bypass aktif di batas ${t.chargeLimitPercent}%`;
  } else {
    els.labelCmdBypass.textContent = "Tahan Cas (Bypass)";
    els.subCmdBypass.textContent = t.chargeBypassSupported
      ? `Otomatis berhenti di ${t.chargeLimitPercent}%`
      : "Coba tahan pengisian daya";
  }

  // Black frame helper
  els.blackFrameHint.classList.toggle("hidden", !(t.blackFrameDetected && t.screenOff && t.screenMode === "PANEL_OFF"));

  // Collapsible details hardware values
  els.valCpuTemp.textContent = t.cpuTempC > 0 ? `${t.cpuTempC.toFixed(1)}°C` : "N/A";
  els.valGraphics.textContent = `${t.downscalePercent}% · ${t.refreshRateHz}Hz`;
  els.valMemory.textContent = `${t.memoryUsedPct}%`;

  // Frame updates
  if (data.frameMeta && data.frameMeta.seq) {
    const kb = Math.round((data.frameMeta.sizeBytes || 0) / 1024);
    els.frameMetaLabel.textContent = `Diperbarui ${formatAgo(data.frameMeta.uploadedAt, serverTime)} · ${kb} KB`;
    if (data.frameMeta.seq !== state.lastFrameSeq) {
      apiFetchFrame(data.frameMeta.seq);
    }
  } else if (!state.liveStreaming) {
    els.frameMetaLabel.textContent = "Live dijeda untuk hemat baterai HP";
  } else {
    els.frameMetaLabel.textContent = "Menunggu gambar pertama dari HP...";
  }

  renderAlerts(t);
  if (state.detailsOpen) {
    renderChart(state.history);
  }
  renderLogs(state.acks, t.alerts || []);
}

function updateUptimeDisplay() {
  const t = state.latestTelemetry;
  if (!t || !t.afkActive || !t.afkStartedAt) {
    els.uptimeLabel.textContent = "Siaga";
    els.uptimeLabel.className = "health-badge tabular";
    return;
  }
  els.uptimeLabel.textContent = formatDuration(Date.now() - t.afkStartedAt);
  els.uptimeLabel.className = "health-badge good tabular";
}

function renderLogs(acks, alerts) {
  const merged = [];
  for (const a of acks) {
    merged.push({ at: a.executedAt || 0, text: a.message || a.type, err: !a.ok });
  }
  for (const al of alerts) {
    merged.push({ at: al.at || 0, text: al.message, err: al.level !== "info" });
  }
  merged.sort((a, b) => b.at - a.at);
  const top = merged.slice(0, 10);

  els.eventLogList.innerHTML = "";
  if (top.length === 0) {
    const li = document.createElement("li");
    li.className = "event-empty";
    li.textContent = "Belum ada aktivitas.";
    els.eventLogList.appendChild(li);
    return;
  }
  for (const item of top) {
    const li = document.createElement("li");
    li.className = "event-item";
    const msg = document.createElement("span");
    msg.className = `event-msg ${item.err ? "event-err" : ""}`;
    msg.textContent = item.text;
    const tm = document.createElement("span");
    tm.className = "event-time tabular";
    tm.textContent = formatClock(item.at);
    li.append(msg, tm);
    els.eventLogList.appendChild(li);
  }
}

function renderChart(history) {
  const canvas = els.telemetryChart;
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(220, Math.floor(rect.width));
  const h = 140;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const pad = { top: 12, right: 10, bottom: 20, left: 30 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  ctx.font = "11px -apple-system, Inter, sans-serif";
  ctx.fillStyle = "#8e8e93";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (const val of [0, 50, 100]) {
    const y = pad.top + plotH - (val / 100) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(String(val), pad.left - 6, y);
  }

  if (!history || history.length < 2) {
    ctx.textAlign = "center";
    ctx.fillText("Mengumpulkan data tren...", pad.left + plotW / 2, pad.top + plotH / 2);
    return;
  }

  const drawLine = (getter, minV, maxV, color) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    history.forEach((pt, idx) => {
      const x = pad.left + (idx / (history.length - 1)) * plotW;
      const v = Math.max(minV, Math.min(maxV, getter(pt)));
      const y = pad.top + plotH - ((v - minV) / (maxV - minV)) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };

  drawLine((p) => Number(p.batt || 0), 0, 100, "#30d158");
  drawLine((p) => Number(p.battTemp || 0), 15, 65, "#ff9f0a");
}

function schedulePoll(delayMs) {
  clearTimeout(state.pollTimer);
  if (!state.connected) return;
  state.pollTimer = setTimeout(runPollTick, delayMs ?? (state.liveStreaming ? 3000 : 8000));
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
  } catch {
    setConnStatus("offline", "Offline");
  } finally {
    state.inFlightState = false;
    schedulePoll();
  }
}

async function connectSession(room, pin, silent = false) {
  const cleanRoom = room.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const cleanPin = pin.trim();
  els.connectError.classList.add("hidden");

  if (cleanRoom.length < 4 || cleanPin.length < 4) {
    els.connectError.textContent = "Kode room dan password minimal 4 karakter.";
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
      // Ignore
    }

    els.connectView.classList.add("hidden");
    els.monitorView.classList.remove("hidden");
    els.btnDisconnect.classList.remove("hidden");
    renderTelemetry(data);

    clearInterval(state.uptimeTimer);
    state.uptimeTimer = setInterval(updateUptimeDisplay, 1000);
    schedulePoll(2500);
    if (!silent) showToast(`Tersambung ke ${cleanRoom}`);
  } catch (err) {
    state.connected = false;
    els.connectError.textContent = err.message || "Tidak bisa masuk ke ruangan.";
    els.connectError.classList.remove("hidden");
    setConnStatus("idle", "Siaga");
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
  setConnStatus("idle", "Siaga");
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

  const stageRect = els.screenStage.getBoundingClientRect();
  const marker = document.createElement("div");
  marker.className = "tap-marker";
  marker.style.left = `${event.clientX - stageRect.left}px`;
  marker.style.top = `${event.clientY - stageRect.top}px`;
  els.tapOverlay.classList.remove("hidden");
  els.tapOverlay.appendChild(marker);
  requestAnimationFrame(() => marker.classList.add("expand"));
  setTimeout(() => marker.remove(), 400);

  sendCommand("TAP", { xNorm, yNorm });
}

function wireEvents() {
  els.relayOriginLabel.textContent = window.location.origin;

  els.connectForm.addEventListener("submit", (e) => {
    e.preventDefault();
    connectSession(els.inputRoom.value, els.inputPin.value);
  });

  els.btnTogglePw.addEventListener("click", () => {
    const isPw = els.inputPin.type === "password";
    els.inputPin.type = isPw ? "text" : "password";
    els.iconEyeOpen.classList.toggle("hidden", isPw);
    els.iconEyeClosed.classList.toggle("hidden", !isPw);
  });

  els.btnDisconnect.addEventListener("click", disconnectSession);

  els.btnSoundToggle.addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    els.btnSoundToggle.setAttribute("aria-pressed", String(state.soundEnabled));
    els.iconSoundOn.classList.toggle("hidden", !state.soundEnabled);
    els.iconSoundOff.classList.toggle("hidden", state.soundEnabled);
    showToast(state.soundEnabled ? "Suara peringatan aktif" : "Suara dibisukan");
  });

  els.btnLiveToggle.addEventListener("click", () => {
    state.liveStreaming = !state.liveStreaming;
    els.btnLiveToggle.classList.toggle("active", state.liveStreaming);
    els.btnLiveToggle.setAttribute("aria-pressed", String(state.liveStreaming));
    els.liveToggleText.textContent = state.liveStreaming ? "Live" : "Dijeda";
    showToast(state.liveStreaming ? "Live dilanjutkan" : "Live dijeda (hemat baterai)");
    schedulePoll(300);
  });

  els.btnSnapshot.addEventListener("click", () => sendCommand("SNAPSHOT"));

  els.btnTapMode.addEventListener("click", () => {
    state.tapMode = !state.tapMode;
    els.btnTapMode.classList.toggle("tap-active", state.tapMode);
    els.btnTapMode.setAttribute("aria-pressed", String(state.tapMode));
    els.screenStage.classList.toggle("tap-ready", state.tapMode);
    els.tapHelperLabel.textContent = state.tapMode
      ? "Mode sentuh aktif: ketuk titik mana saja pada layar di atas."
      : "Ketuk \"Sentuh Layar\" kalau ingin menekan tombol di layar game dari sini.";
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

  els.btnCmdToggleScreen.addEventListener("click", () => {
    const isOff = Boolean(state.latestTelemetry && state.latestTelemetry.screenOff);
    sendCommand(isOff ? "SCREEN_ON" : "SCREEN_OFF");
  });

  els.btnCmdBypass.addEventListener("click", () => {
    const nextEnabled = !(state.latestTelemetry && state.latestTelemetry.chargeBypassActive);
    sendCommand("TOGGLE_BYPASS", { enabled: nextEnabled });
  });

  els.btnCmdRelaunch.addEventListener("click", () => sendCommand("RELAUNCH_GAME"));
  els.btnCmdStopAfk.addEventListener("click", () => els.confirmModal.classList.remove("hidden"));
  els.btnConfirmCancel.addEventListener("click", () => els.confirmModal.classList.add("hidden"));
  els.btnConfirmOk.addEventListener("click", () => {
    els.confirmModal.classList.add("hidden");
    sendCommand("STOP_AFK");
  });

  els.btnToggleDetails.addEventListener("click", () => {
    state.detailsOpen = !state.detailsOpen;
    els.btnToggleDetails.setAttribute("aria-expanded", String(state.detailsOpen));
    els.chevronDetails.classList.toggle("open", state.detailsOpen);
    els.detailsBody.classList.toggle("hidden", !state.detailsOpen);
    if (state.detailsOpen) {
      requestAnimationFrame(() => renderChart(state.history));
    }
  });

  document.querySelectorAll(".key-pill[data-key]").forEach((btn) => {
    btn.addEventListener("click", () => sendCommand("KEYEVENT", { keyCode: Number(btn.dataset.key) }));
  });
  els.btnSwipeUp.addEventListener("click", () => {
    sendCommand("SWIPE", { x1Norm: 0.5, y1Norm: 0.65, x2Norm: 0.5, y2Norm: 0.35, durationMs: 260 });
  });
  els.btnCmdCool.addEventListener("click", () => sendCommand("THERMAL_COOLDOWN"));

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.connected) schedulePoll(200);
  });

  window.addEventListener("resize", () => {
    if (state.connected && state.detailsOpen && state.history.length > 0) {
      renderChart(state.history);
    }
  });
}

function bootstrapSession() {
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
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved && saved.room && saved.pin) {
      els.inputRoom.value = saved.room;
      els.inputPin.value = saved.pin;
      connectSession(saved.room, saved.pin, true);
    }
  } catch {
    // Ignore
  }
}

wireEvents();
bootstrapSession();
