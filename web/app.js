"use strict";

/* =========================================================================
 * Vision Measure - frontend
 * Menggambar frame + overlay ke canvas, mengirim frame ke server lewat
 * WebSocket, lalu menampilkan hasil ukur.
 * ========================================================================= */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const COLORS = {
  contour: "rgba(52, 211, 153, 0.9)",
  contourSelected: "#5eead4",
  box: "rgba(244, 114, 182, 0.85)",
  boxSelected: "#f9a8d4",
  dimension: "rgba(250, 232, 255, 0.95)",
  labelBg: "rgba(8, 13, 26, 0.88)",
  labelText: "#ffe4f6",
  marker: "#fbbf24",
};

const canvas = $("#canvas");
const ctx = canvas.getContext("2d");
const video = $("#video");
const sendCanvas = $("#sendCanvas");
const sendCtx = sendCanvas.getContext("2d");

const el = {
  statusPill: $("#statusPill"),
  statusText: $("#statusText"),
  fpsValue: $("#fpsValue"),
  btnStart: $("#btnStart"),
  btnStartIcon: $("#btnStartIcon"),
  btnStartLabel: $("#btnStartLabel"),
  btnTheme: $("#btnTheme"),
  btnCapture: $("#btnCapture"),
  sourceSwitch: $("#sourceSwitch"),
  sourceTag: $("#sourceTag"),
  cameraSelect: $("#cameraSelect"),
  webcamField: $("#webcamField"),
  uploadField: $("#uploadField"),
  serverField: $("#serverField"),
  fileInput: $("#fileInput"),
  filePicker: $("#filePicker"),
  fileName: $("#fileName"),
  fileBtnLabel: $("#fileBtnLabel"),
  btnFileClear: $("#btnFileClear"),
  serverIndex: $("#serverIndex"),
  btnServerConnect: $("#btnServerConnect"),
  btnDemo: $("#btnDemo"),
  thresholdSwitch: $("#thresholdSwitch"),
  thrField: $("#thrField"),
  thrRange: $("#thrRange"),
  thrValue: $("#thrValue"),
  minAreaRange: $("#minAreaRange"),
  minAreaValue: $("#minAreaValue"),
  blurRange: $("#blurRange"),
  blurValue: $("#blurValue"),
  rejectBorder: $("#rejectBorder"),
  showDims: $("#showDims"),
  calBadge: $("#calBadge"),
  calStatus: $("#calStatus"),
  calTabs: $("#calTabs"),
  btnPickRef: $("#btnPickRef"),
  refPicked: $("#refPicked"),
  refPx: $("#refPx"),
  refCmLong: $("#refCmLong"),
  refCmShort: $("#refCmShort"),
  btnApplyRef: $("#btnApplyRef"),
  btnPickPoints: $("#btnPickPoints"),
  pointsPicked: $("#pointsPicked"),
  ptCmW: $("#ptCmW"),
  ptCmH: $("#ptCmH"),
  btnApplyPoints: $("#btnApplyPoints"),
  manualPpc: $("#manualPpc"),
  btnApplyManual: $("#btnApplyManual"),
  btnResetCal: $("#btnResetCal"),
  stageEmpty: $("#stageEmpty"),
  stageFrame: $("#stageFrame"),
  chipRes: $("#chipRes"),
  chipCal: $("#chipCal"),
  chipVideo: $("#chipVideo"),
  videoControls: $("#videoControls"),
  videoSeek: $("#videoSeek"),
  videoSeekFill: $("#videoSeekFill"),
  videoSeekThumb: $("#videoSeekThumb"),
  videoSeekTip: $("#videoSeekTip"),
  videoTime: $("#videoTime"),
  btnVideoPlay: $("#btnVideoPlay"),
  hintBar: $("#hintBar"),
  resultsBody: $("#resultsBody"),
  countTag: $("#countTag"),
  detailId: $("#detailId"),
  detailGrid: $("#detailGrid"),
  btnCsv: $("#btnCsv"),
  btnCopy: $("#btnCopy"),
  toastWrap: $("#toastWrap"),
  detectTag: $("#detectTag"),
};

const state = {
  source: "webcam",
  stream: null,
  ws: null,
  wsKind: null,
  running: false,
  uploadKind: null, // null | "image" | "video"
  videoUrl: null,
  videoName: null,
  videoTick: 0,
  videoObserver: null,
  seeking: false,
  seekResume: false,
  frameImage: null,
  sourceBlob: null,
  detections: [],
  calibration: { mode: "none", active: false, summary: "Belum terkalibrasi" },
  settings: { blur: 5, threshold: null, min_area_ratio: 0.0015, max_objects: 12, reject_border: true },
  thresholdMode: "auto",
  selectedId: null,
  hoverId: null,
  picking: null,
  pickedPoints: [],
  reference: null,
  showDims: true,
  theme: "dark",
  fps: { count: 0, value: 0, last: performance.now() },
  lastSend: 0,
  sending: false,
  resultsSignature: "",
  detailSignature: "",
  canvasVisible: false,
  lastFrameSize: { width: 0, height: 0 },
};

/* -------------------------------------------------------------------------
 * Utilitas
 * ---------------------------------------------------------------------- */

function debounce(fn, delay) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(message, tone = "info", timeout = 4800) {
  const node = document.createElement("div");
  node.className = "toast";
  node.dataset.tone = tone;
  node.innerHTML = message;
  el.toastWrap.appendChild(node);
  setTimeout(() => {
    node.style.transition = "opacity .25s ease, transform .25s ease";
    node.style.opacity = "0";
    node.style.transform = "translateY(6px)";
    setTimeout(() => node.remove(), 260);
  }, timeout);
}

function setStatus(text, tone = "idle") {
  el.statusText.textContent = text;
  el.statusPill.dataset.tone = tone;
}

function setHint(text, active = false) {
  el.hintBar.textContent = text;
  el.hintBar.classList.toggle("active", Boolean(active));
}

/* -------------------------------------------------------------------------
 * Tema terang / gelap
 * ---------------------------------------------------------------------- */

const THEME_KEY = "vm-theme";

function storedTheme() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch (error) {
    return null;
  }
}

function systemTheme() {
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

function applyTheme(theme, persist = false) {
  const next = theme === "light" ? "light" : "dark";
  state.theme = next;
  document.documentElement.dataset.theme = next;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", next === "light" ? "#eef2f9" : "#070b16");

  if (el.btnTheme) {
    const toLight = next !== "light";
    const label = toLight ? "Ganti ke mode terang" : "Ganti ke mode gelap";
    el.btnTheme.title = label;
    el.btnTheme.setAttribute("aria-label", label);
    el.btnTheme.setAttribute("aria-pressed", next === "light" ? "true" : "false");
  }

  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (error) {
      /* localStorage bisa diblokir; abaikan */
    }
  }
}

function toggleTheme() {
  applyTheme(state.theme === "light" ? "dark" : "light", true);
}

function watchSystemTheme() {
  if (!window.matchMedia) return;
  const query = window.matchMedia("(prefers-color-scheme: light)");
  const handler = (event) => {
    if (!storedTheme()) applyTheme(event.matches ? "light" : "dark");
  };
  if (typeof query.addEventListener === "function") query.addEventListener("change", handler);
  else if (typeof query.addListener === "function") query.addListener(handler);
}

async function readError(response) {
  try {
    const data = await response.json();
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail) && data.detail.length) {
      return data.detail.map((item) => item.msg || "tidak valid").join(", ");
    }
  } catch (error) {
    /* abaikan */
  }
  return `Permintaan gagal (${response.status}).`;
}

function formatCm(value) {
  return value.toFixed(2);
}

function compactNumber(value) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e4) return `${(value / 1e3).toFixed(1)}k`;
  return value.toFixed(0);
}

function timestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Gambar tidak dapat dibaca."));
    image.src = url;
  });
}

/* -------------------------------------------------------------------------
 * Kanvas
 * ---------------------------------------------------------------------- */

function syncCanvas(width, height) {
  if (!width || !height) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  state.lastFrameSize = { width, height };
}

function setCanvasVisible(visible) {
  if (state.canvasVisible === visible) return;
  state.canvasVisible = visible;
  canvas.classList.toggle("hidden", !visible);
  el.stageEmpty.classList.toggle("hidden", visible);
}

function playingVideoSource() {
  if (state.source === "webcam") return Boolean(state.stream);
  if (state.source === "upload") return state.uploadKind === "video";
  return false;
}

function drawBase() {
  if (playingVideoSource() && video.readyState >= 2) {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) return false;
    syncCanvas(width, height);
    ctx.drawImage(video, 0, 0, width, height);
    return true;
  }
  const image = state.frameImage;
  if (!image) return false;
  const width = image.width || image.naturalWidth;
  const height = image.height || image.naturalHeight;
  if (!width || !height) return false;
  syncCanvas(width, height);
  ctx.drawImage(image, 0, 0, width, height);
  return true;
}

function canvasPointFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (canvas.width / rect.width),
    y: (event.clientY - rect.top) * (canvas.height / rect.height),
  };
}

function roundRectPath(x, y, width, height, radius) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, width, height, radius);
    return;
  }
  const r = Math.min(radius, width / 2, height / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function polyPath(points) {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/* -------------------------------------------------------------------------
 * Overlay
 * ---------------------------------------------------------------------- */

function lineScale() {
  return Math.max(1, canvas.width / 900);
}

function arrowHead(tip, from, size) {
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const baseX = tip[0] - size * Math.cos(angle);
  const baseY = tip[1] - size * Math.sin(angle);
  const perpX = -Math.sin(angle);
  const perpY = Math.cos(angle);
  ctx.beginPath();
  ctx.moveTo(tip[0], tip[1]);
  ctx.lineTo(baseX + perpX * size * 0.42, baseY + perpY * size * 0.42);
  ctx.lineTo(baseX - perpX * size * 0.42, baseY - perpY * size * 0.42);
  ctx.closePath();
  ctx.fill();
}

function drawLabel(text, x, y, selected) {
  const fontSize = Math.max(13, Math.round(canvas.width / 62));
  ctx.save();
  ctx.font = `600 ${fontSize}px ${FONT}`;
  const textWidth = ctx.measureText(text).width;
  const padX = fontSize * 0.5;
  const padY = fontSize * 0.32;
  const boxWidth = textWidth + padX * 2;
  const boxHeight = fontSize + padY * 2;
  const boxX = Math.min(Math.max(x - boxWidth / 2, 4), Math.max(4, canvas.width - boxWidth - 4));
  const boxY = Math.min(Math.max(y - boxHeight / 2, 4), Math.max(4, canvas.height - boxHeight - 4));

  roundRectPath(boxX, boxY, boxWidth, boxHeight, fontSize * 0.38);
  ctx.fillStyle = COLORS.labelBg;
  ctx.fill();
  ctx.strokeStyle = selected ? "rgba(249, 168, 212, 0.9)" : "rgba(244, 214, 255, 0.38)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = selected ? "#ffe4f6" : COLORS.labelText;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, boxX + boxWidth / 2, boxY + boxHeight / 2 + 0.5);
  ctx.restore();
}

function drawEdgeDimension(box, edgeIndex, text, selected) {
  const start = box[edgeIndex];
  const end = box[(edgeIndex + 1) % 4];
  const center = [
    box.reduce((sum, p) => sum + p[0], 0) / 4,
    box.reduce((sum, p) => sum + p[1], 0) / 4,
  ];
  const midX = (start[0] + end[0]) / 2;
  const midY = (start[1] + end[1]) / 2;

  let nx = -(end[1] - start[1]);
  let ny = end[0] - start[0];
  const length = Math.hypot(nx, ny) || 1;
  nx /= length;
  ny /= length;
  if ((midX - center[0]) * nx + (midY - center[1]) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }

  const k = lineScale();
  const offset = Math.max(20, canvas.width / 55);
  const a = [start[0] + nx * offset, start[1] + ny * offset];
  const b = [end[0] + nx * offset, end[1] + ny * offset];

  ctx.save();
  ctx.strokeStyle = COLORS.dimension;
  ctx.fillStyle = COLORS.dimension;
  ctx.lineWidth = Math.max(1.1, 1.3 * k);

  ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.moveTo(start[0] + nx * 3 * k, start[1] + ny * 3 * k);
  ctx.lineTo(a[0] + nx * 7 * k, a[1] + ny * 7 * k);
  ctx.moveTo(end[0] + nx * 3 * k, end[1] + ny * 3 * k);
  ctx.lineTo(b[0] + nx * 7 * k, b[1] + ny * 7 * k);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();

  const head = Math.max(6, 7 * k);
  arrowHead(a, b, head);
  arrowHead(b, a, head);

  drawLabel(text, midX + nx * (offset + 12 * k), midY + ny * (offset + 12 * k), selected);
  ctx.restore();
}

function drawDetection(detection) {
  const selected = detection.id === state.selectedId;
  const hovered = detection.id === state.hoverId;
  const k = lineScale();

  ctx.save();
  ctx.lineJoin = "round";

  // kontur objek
  if (detection.contour && detection.contour.length > 2) {
    polyPath(detection.contour);
    ctx.strokeStyle = selected ? COLORS.contourSelected : COLORS.contour;
    ctx.lineWidth = (selected ? 3.2 : hovered ? 2.6 : 2) * k;
    if (selected) {
      ctx.shadowColor = "rgba(52, 211, 153, 0.75)";
      ctx.shadowBlur = 16;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // kotak pembatas yang ikut berputar
  polyPath(detection.box);
  ctx.strokeStyle = selected ? COLORS.boxSelected : COLORS.box;
  ctx.lineWidth = (selected ? 2.4 : 1.6) * k;
  ctx.setLineDash(selected ? [] : []);
  ctx.stroke();

  // sudut kotak
  const dotRadius = Math.max(2.4, 3 * k);
  ctx.fillStyle = selected ? "#fdf2f8" : "rgba(253, 242, 248, 0.85)";
  detection.box.forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
    ctx.fill();
  });

  if (state.showDims) {
    const box = detection.box;
    const edges = box.map((point, index) => {
      const next = box[(index + 1) % 4];
      return Math.hypot(next[0] - point[0], next[1] - point[1]);
    });
    const longFirst = edges[0] + edges[2] >= edges[1] + edges[3];
    const longIndex = longFirst ? 0 : 1;

    const measured = detection.cm;
    const longText = measured
      ? `${formatCm(measured.long)} cm`
      : `${detection.px.long.toFixed(0)} px`;
    const shortText = measured
      ? `${formatCm(measured.short)} cm`
      : `${detection.px.short.toFixed(0)} px`;

    drawEdgeDimension(box, longIndex, longText, selected);
    drawEdgeDimension(box, (longIndex + 1) % 4, shortText, selected);
  }

  ctx.restore();
}

function drawPickMarkers() {
  if (!state.pickedPoints.length) return;
  const k = lineScale();
  state.pickedPoints.forEach(([x, y], index) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, Math.max(7, 9 * k), 0, Math.PI * 2);
    ctx.fillStyle = "rgba(251, 191, 36, 0.22)";
    ctx.fill();
    ctx.strokeStyle = COLORS.marker;
    ctx.lineWidth = Math.max(1.6, 2 * k);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, 2.6 * k), 0, Math.PI * 2);
    ctx.fillStyle = COLORS.marker;
    ctx.fill();

    const fontSize = Math.max(12, Math.round(canvas.width / 70));
    ctx.font = `700 ${fontSize}px ${FONT}`;
    ctx.fillStyle = COLORS.marker;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(String(index + 1), x + Math.max(8, 10 * k), y - Math.max(6, 8 * k));
    ctx.restore();
  });
}

function drawOverlay() {
  for (const detection of state.detections) drawDetection(detection);
}

/* -------------------------------------------------------------------------
 * Sumber gambar
 * ---------------------------------------------------------------------- */

function closeSocket() {
  if (state.ws) {
    const socket = state.ws;
    state.ws = null;
    state.wsKind = null;
    try {
      socket.onclose = null;
      socket.close();
    } catch (error) {
      /* abaikan */
    }
  }
}

async function freezeFrame() {
  if (state.source !== "webcam") return;
  if (!state.stream || video.readyState < 2 || !video.videoWidth) return;
  try {
    const bitmap = await createImageBitmap(video);
    if (state.frameImage && state.frameImage.close) state.frameImage.close();
    state.frameImage = bitmap;
  } catch (error) {
    /* abaikan */
  }
}

async function stopLive() {
  if (state.source === "webcam") await freezeFrame();
  closeSocket();
  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }
  if (state.uploadKind === "video") {
    video.pause();
  } else {
    video.srcObject = null;
  }
  state.running = false;
  updateSourceUI();
  setStatus("Siaga", "idle");
}

function updateSourceUI() {
  const videoMode = state.source === "upload" && state.uploadKind === "video";
  const labels = {
    webcam: "Webcam",
    upload: videoMode ? "Video" : state.uploadKind === "image" ? "Gambar" : "Unggah",
    server: "Kamera Server",
  };
  el.sourceTag.textContent = labels[state.source] || state.source;
  $$("#sourceSwitch button").forEach((button) => {
    button.classList.toggle("active", button.dataset.source === state.source);
  });
  el.webcamField.classList.toggle("hidden", state.source !== "webcam");
  el.uploadField.classList.toggle("hidden", state.source !== "upload");
  el.serverField.classList.toggle("hidden", state.source !== "server");
  if (state.running) {
    el.btnStartIcon.textContent = "■";
    el.btnStartLabel.textContent = videoMode ? "Jeda" : "Hentikan";
  } else if (videoMode) {
    el.btnStartIcon.textContent = "▶";
    el.btnStartLabel.textContent = "Putar";
  } else if (state.source === "upload") {
    el.btnStartIcon.textContent = "＋";
    el.btnStartLabel.textContent = "Pilih Berkas";
  } else {
    el.btnStartIcon.textContent = "▶";
    el.btnStartLabel.textContent = "Mulai Kamera";
  }
}

function setFileName(name, kind = null) {
  const hasName = Boolean(name);
  const text = hasName ? name : "Belum ada berkas";
  el.fileName.textContent = text;
  el.fileName.title = text;
  el.fileName.classList.toggle("is-set", hasName);
  el.btnFileClear.classList.toggle("hidden", !hasName);
  el.fileBtnLabel.textContent = hasName ? "Ganti berkas" : "Pilih berkas";
  el.filePicker.title = hasName ? `${kind === "video" ? "Video" : "Gambar"}: ${name}` : "";
}

function clearVideo() {
  if (state.videoUrl) {
    URL.revokeObjectURL(state.videoUrl);
    state.videoUrl = null;
  }
  state.videoName = null;
  state.uploadKind = null;
  state.videoTick = 0;
  state.seeking = false;
  state.seekResume = false;
  if (video.src) {
    try {
      video.pause();
    } catch (error) {
      /* abaikan */
    }
    video.removeAttribute("src");
    video.load();
  }
  el.chipVideo.classList.add("hidden");
  el.videoControls.classList.add("hidden");
  el.videoControls.classList.remove("playing");
  el.stageFrame.classList.remove("video-mode");
  el.videoSeekFill.style.width = "0%";
  el.videoSeekThumb.style.left = "0%";
  el.videoTime.textContent = "0:00 / 0:00";
  setFileName(null);
}

function resetUpload() {
  clearVideo();
  state.frameImage = null;
  state.sourceBlob = null;
  state.detections = [];
  state.selectedId = null;
  state.hoverId = null;
  state.running = false;
  cancelPicking();
  el.fileInput.value = "";
  updateSourceUI();
  setCanvasVisible(false);
  renderResults(true);
  renderDetail();
  el.chipRes.textContent = "—";
  setStatus("Siaga", "idle");
  setHint("Pilih berkas gambar atau video untuk dianalisis.");
}

async function setSource(source) {
  if (state.source === source) {
    if (source === "upload") el.fileInput.click();
    return;
  }
  await stopLive();
  clearVideo();
  state.source = source;
  state.frameImage = null;
  state.sourceBlob = null;
  state.detections = [];
  state.selectedId = null;
  state.hoverId = null;
  cancelPicking();
  updateSourceUI();
  setCanvasVisible(false);
  renderResults(true);
  renderDetail();
  renderCalibration();
  el.chipRes.textContent = "—";

  if (source === "webcam") {
    setHint("Tekan “Mulai Kamera” untuk mengaktifkan webcam.");
    setStatus("Siaga", "idle");
  } else if (source === "upload") {
    setHint("Pilih berkas gambar atau video untuk dianalisis.");
    el.fileInput.click();
  } else {
    setHint("Tentukan indeks kamera server lalu tekan Hubungkan.");
    setStatus("Siaga", "idle");
  }
}

async function startWebcam() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast("Browser ini tidak mendukung akses kamera.", "error");
    return;
  }
  setStatus("Menyalakan kamera…", "busy");
  try {
    const deviceId = el.cameraSelect.value;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      },
    });
    state.stream = stream;
    state.frameImage = null;
    video.srcObject = stream;
    await video.play().catch(() => {});
    state.source = "webcam";
    state.running = true;
    updateSourceUI();
    await refreshCameraList();
    connectStreamSocket();
    setStatus("Kamera aktif", "live");
    setHint("Klik objek untuk detail. Kalibrasi agar hasil keluar dalam cm.");
  } catch (error) {
    setStatus("Kamera gagal", "error");
    toast(`Tidak dapat mengakses kamera: ${escapeHtml(error.message || error)}`, "error");
    setHint("Gunakan “Unggah” atau “Muat gambar contoh” untuk mencoba tanpa kamera.");
  }
}

function openSocket(path) {
  try {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${location.host}${path}`);
    socket.binaryType = "arraybuffer";
    return socket;
  } catch (error) {
    toast("WebSocket tidak tersedia di browser ini.", "error");
    return null;
  }
}

function connectStreamSocket() {
  closeSocket();
  const socket = openSocket("/ws/stream");
  if (!socket) return;
  state.ws = socket;
  state.wsKind = "client";
  socket.onmessage = handleSocketMessage;
  socket.onclose = () => {
    if (state.ws === socket) {
      state.ws = null;
      state.wsKind = null;
    }
  };
}

async function connectServer() {
  await stopLive();
  state.source = "server";
  state.frameImage = null;
  state.sourceBlob = null;
  state.detections = [];
  state.selectedId = null;
  updateSourceUI();
  setCanvasVisible(false);

  const index = Math.max(0, Number(el.serverIndex.value || 0));
  const socket = openSocket(`/ws/server?index=${index}`);
  if (!socket) return;

  state.ws = socket;
  state.wsKind = "server";
  state.running = true;
  updateSourceUI();
  setStatus("Menghubungkan kamera server…", "busy");
  setHint("Menunggu frame dari kamera server…");

  socket.onopen = () => setStatus("Kamera server aktif", "live");
  socket.onmessage = handleSocketMessage;
  socket.onclose = () => {
    if (state.ws === socket) {
      state.ws = null;
      state.wsKind = null;
    }
    if (state.source === "server" && state.running) {
      state.running = false;
      updateSourceUI();
      setStatus("Kamera server terputus", "error");
    }
  };
}

async function refreshCameraList() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras = devices.filter((device) => device.kind === "videoinput");
    const current = el.cameraSelect.value;
    el.cameraSelect.innerHTML = '<option value="">Kamera default</option>';
    cameras.forEach((camera, index) => {
      const option = document.createElement("option");
      option.value = camera.deviceId;
      option.textContent = camera.label || `Kamera ${index + 1}`;
      el.cameraSelect.appendChild(option);
    });
    if (current && cameras.some((camera) => camera.deviceId === current)) {
      el.cameraSelect.value = current;
    }
  } catch (error) {
    /* daftar kamera opsional */
  }
}

/* -------------------------------------------------------------------------
 * WebSocket
 * ---------------------------------------------------------------------- */

function handleSocketMessage(event) {
  if (typeof event.data !== "string") return;
  let message;
  try {
    message = JSON.parse(event.data);
  } catch (error) {
    return;
  }

  if (message.type === "error") {
    setStatus("Error", "error");
    toast(escapeHtml(message.message || "Terjadi kesalahan."), "error");
    if (message.message && message.message.includes("Kamera server")) {
      state.running = false;
      updateSourceUI();
    }
    return;
  }
  if (message.type !== "result") return;

  state.fps.count += 1;
  if (message.frame_jpeg) applyServerFrame(message.frame_jpeg);
  applyResult(message);
}

function applyServerFrame(base64) {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    createImageBitmap(new Blob([bytes], { type: "image/jpeg" }))
      .then((bitmap) => {
        if (state.wsKind !== "server") {
          if (bitmap.close) bitmap.close();
          return;
        }
        if (state.frameImage && state.frameImage.close) state.frameImage.close();
        state.frameImage = bitmap;
      })
      .catch(() => {});
  } catch (error) {
    /* frame rusak, lewati */
  }
}

function applyResult(message) {
  state.detections = Array.isArray(message.detections) ? message.detections : [];
  if (message.calibration) state.calibration = message.calibration;
  if (message.frame) {
    el.chipRes.textContent = `${message.frame.width} × ${message.frame.height} px`;
  }
  if (state.selectedId && !state.detections.some((detection) => detection.id === state.selectedId)) {
    state.selectedId = null;
  }
  renderResults();
  renderCalibration();
  renderDetail();
}

function maybeSendFrame(now) {
  if (state.wsKind !== "client" || !state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  if (!playingVideoSource() || state.sending) return;
  if (document.hidden) return;
  if (now - state.lastSend < 100) return;
  if (video.readyState < 2 || video.paused) return;

  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return;

  const targetWidth = Math.min(1024, width);
  const scale = targetWidth / width;
  const sendWidth = Math.max(1, Math.round(width * scale));
  const sendHeight = Math.max(1, Math.round(height * scale));
  if (sendCanvas.width !== sendWidth || sendCanvas.height !== sendHeight) {
    sendCanvas.width = sendWidth;
    sendCanvas.height = sendHeight;
  }

  sendCtx.drawImage(video, 0, 0, sendWidth, sendHeight);
  state.sending = true;
  state.lastSend = now;
  sendCanvas.toBlob(
    (blob) => {
      state.sending = false;
      if (!blob) return;
      if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(blob);
    },
    "image/jpeg",
    0.72
  );
}

/* -------------------------------------------------------------------------
 * Loop render
 * ---------------------------------------------------------------------- */

function updateFps(now) {
  if (now - state.fps.last < 1000) return;
  state.fps.value = state.fps.count;
  state.fps.count = 0;
  state.fps.last = now;
  el.fpsValue.textContent = String(state.fps.value);
}

function loop(now) {
  requestAnimationFrame(loop);
  const painted = drawBase();
  setCanvasVisible(painted);
  if (painted) {
    drawOverlay();
    drawPickMarkers();
  }
  updateVideoUi();
  maybeSendFrame(now);
  updateFps(now);
}

/* -------------------------------------------------------------------------
 * Tabel hasil & detail
 * ---------------------------------------------------------------------- */

function detectionSignature() {
  return state.detections
    .map((detection) => {
      const cm = detection.cm ? `${detection.cm.long.toFixed(1)}x${detection.cm.short.toFixed(1)}` : "-";
      return `${detection.id}:${cm}:${Math.round(detection.px.long)}:${Math.round(detection.px.short)}`;
    })
    .join("|");
}

function renderResults(force = false) {
  const signature = `${state.calibration.active}|${detectionSignature()}`;
  el.countTag.textContent = `${state.detections.length} objek`;

  if (!force && signature === state.resultsSignature) {
    updateSelectionClasses();
    return;
  }
  state.resultsSignature = signature;

  if (!state.detections.length) {
    el.resultsBody.innerHTML =
      '<tr class="empty-row"><td colspan="4">Belum ada objek terdeteksi</td></tr>';
    return;
  }

  const rows = state.detections.map((detection) => {
    const measured = detection.cm;
    const dimension = measured
      ? `<strong>${formatCm(measured.long)} × ${formatCm(measured.short)}</strong><span class="unit">cm</span>`
      : `<strong>${detection.px.long.toFixed(0)} × ${detection.px.short.toFixed(0)}</strong><span class="unit">px</span>`;
    const area = measured
      ? `${measured.area.toFixed(1)}<span class="unit">cm²</span>`
      : `${compactNumber(detection.px.area)}<span class="unit">px²</span>`;
    return `<tr data-id="${detection.id}">
      <td><span class="swatch"></span>${detection.id}</td>
      <td>${dimension}</td>
      <td>${area}</td>
      <td>${detection.angle.toFixed(1)}°</td>
    </tr>`;
  });
  el.resultsBody.innerHTML = rows.join("");
  updateSelectionClasses();
}

function updateSelectionClasses() {
  $$("#resultsBody tr[data-id]").forEach((row) => {
    row.classList.toggle("selected", Number(row.dataset.id) === state.selectedId);
  });
}

function renderDetail() {
  const detection = state.detections.find((item) => item.id === state.selectedId);
  const signature = detection
    ? [
        detection.id,
        detection.px.long.toFixed(1),
        detection.px.short.toFixed(1),
        detection.angle.toFixed(1),
        detection.cm ? `${detection.cm.long},${detection.cm.short},${detection.cm.area}` : "-",
      ].join(":")
    : "none";
  if (signature === state.detailSignature) return;
  state.detailSignature = signature;

  if (!detection) {
    el.detailId.textContent = "—";
    el.detailGrid.innerHTML =
      '<p class="detail-empty">Pilih objek pada gambar atau tabel untuk melihat detail pengukuran.</p>';
    return;
  }

  el.detailId.textContent = `#${detection.id}`;
  const measured = detection.cm;
  const quality = detection.quality || { solidity: 0, fill: 0 };

  const items = [
    ["Panjang", measured ? `${formatCm(measured.long)} cm` : `${detection.px.long.toFixed(1)} px`],
    ["Lebar", measured ? `${formatCm(measured.short)} cm` : `${detection.px.short.toFixed(1)} px`],
    ["Luas", measured ? `${measured.area.toFixed(2)} cm²` : `${compactNumber(detection.px.area)} px²`],
    ["Keliling", measured ? `${measured.perimeter.toFixed(1)} cm` : `${detection.px.perimeter.toFixed(0)} px`],
    ["Rotasi", `${detection.angle.toFixed(1)}°`],
    ["Soliditas", quality.solidity.toFixed(3)],
    ["Ukuran piksel", `${detection.px.long.toFixed(1)} × ${detection.px.short.toFixed(1)}`],
    ["Pusat", `${detection.center[0].toFixed(0)}, ${detection.center[1].toFixed(0)}`],
  ];

  el.detailGrid.innerHTML = items
    .map(
      ([label, value]) =>
        `<div class="detail-item"><span>${label}</span><strong>${value}</strong></div>`
    )
    .join("");
}

function selectDetection(id) {
  state.selectedId = id;
  updateSelectionClasses();
  renderDetail();
  if (id) {
    const detection = state.detections.find((item) => item.id === id);
    if (detection && detection.cm) {
      setHint(`Objek #${id}: ${formatCm(detection.cm.long)} × ${formatCm(detection.cm.short)} cm.`);
    } else if (detection) {
      setHint(`Objek #${id}: ${detection.px.long.toFixed(0)} × ${detection.px.short.toFixed(0)} px.`);
    }
  }
}

/* -------------------------------------------------------------------------
 * Kalibrasi
 * ---------------------------------------------------------------------- */

function renderCalibration() {
  const calibration = state.calibration || {};
  const active = Boolean(calibration.active);
  el.calBadge.dataset.active = active ? "true" : "false";
  el.calBadge.textContent = active
    ? calibration.mode === "homography"
      ? "Perspektif"
      : "Skala"
    : "Belum";
  el.chipCal.textContent = active ? calibration.summary : "Belum terkalibrasi";
  el.chipCal.classList.toggle("ok", active);
  el.calStatus.innerHTML = active
    ? `Kalibrasi aktif: <strong>${escapeHtml(calibration.summary)}</strong>. Semua objek diukur memakai referensi ini.`
    : "Objek diukur dalam piksel. Kalibrasi agar hasil keluar dalam cm.";
}

async function postCalibration(payload) {
  setStatus("Menyimpan kalibrasi…", "busy");
  try {
    const response = await fetch("/api/calibration", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(await readError(response));
    const data = await response.json();
    state.calibration = data.calibration;
    renderCalibration();
    (data.warnings || []).forEach((warning) => toast(escapeHtml(warning), "warn", 7000));
    toast(`Kalibrasi aktif: <strong>${escapeHtml(data.calibration.summary)}</strong>`, "ok");
    setStatus("Terkalibrasi", "idle");
    setHint("Kalibrasi diterapkan. Semua objek kini diukur dalam cm.");
    if (state.source !== "webcam") await reanalyzeCurrent();
    return true;
  } catch (error) {
    setStatus("Kalibrasi gagal", "error");
    toast(escapeHtml(error.message), "error");
    return false;
  }
}

function currentFrameBlob(type = "image/jpeg", quality = 0.9) {
  return new Promise((resolve) => {
    const width = state.lastFrameSize.width || canvas.width;
    const height = state.lastFrameSize.height || canvas.height;
    if (!width || !height) {
      resolve(null);
      return;
    }
    const off = document.createElement("canvas");
    off.width = width;
    off.height = height;
    const octx = off.getContext("2d");
    if (playingVideoSource() && video.readyState >= 2) {
      octx.drawImage(video, 0, 0, width, height);
    } else if (state.frameImage) {
      octx.drawImage(state.frameImage, 0, 0, width, height);
    } else {
      resolve(null);
      return;
    }
    off.toBlob((blob) => resolve(blob), type, quality);
  });
}

async function reanalyzeCurrent() {
  if (state.running) return; // aliran langsung otomatis memakai kalibrasi terbaru
  if (state.uploadKind === "video") {
    const blob = await currentFrameBlob();
    if (blob) await analyzeImageBlob(blob);
    return;
  }
  if (!state.sourceBlob) return;
  await analyzeImageBlob(state.sourceBlob);
}

function chooseReference(detection) {
  state.picking = null;
  state.reference = detection;
  state.selectedId = detection.id;
  canvas.classList.remove("pickable");
  el.refPicked.classList.remove("hidden");
  el.refPx.textContent = `${detection.px.long.toFixed(0)} × ${detection.px.short.toFixed(0)}`;
  el.btnPickRef.textContent = "Pilih ulang objek";
  setHint(`Referensi #${detection.id} dipilih. Masukkan ukuran aslinya (cm).`, true);
  setStatus("Referensi dipilih", "idle");
  renderResults(true);
  renderDetail();
  el.refCmLong.focus();
}

function cancelPicking() {
  state.picking = null;
  state.pickedPoints = [];
  canvas.classList.remove("pickable");
  canvas.style.cursor = "default";
  el.btnPickRef.textContent = "Pilih objek referensi";
  el.btnPickPoints.textContent = "Tandai 4 titik";
  el.pointsPicked.classList.add("hidden");
}

async function applyReference() {
  const detection = state.reference;
  if (!detection) {
    toast("Pilih objek referensi terlebih dahulu.", "warn");
    return;
  }
  const longCm = Number(el.refCmLong.value);
  const shortCm = Number(el.refCmShort.value);
  if (!(longCm > 0) || !(shortCm > 0)) {
    toast("Isi panjang dan lebar referensi dalam cm.", "warn");
    el.refCmLong.focus();
    return;
  }
  const ok = await postCalibration({
    mode: "reference",
    px_long: detection.px.long,
    px_short: detection.px.short,
    cm_long: longCm,
    cm_short: shortCm,
  });
  if (ok) el.refPicked.classList.add("hidden");
}

function startPointPick() {
  if (state.picking === "points") {
    cancelPicking();
    setHint("Penandaan titik dibatalkan.");
    return;
  }
  state.picking = "points";
  state.pickedPoints = [];
  el.pointsPicked.classList.add("hidden");
  canvas.classList.add("pickable");
  canvas.style.cursor = "crosshair";
  el.btnPickPoints.textContent = "Batalkan penandaan";
  setHint("Klik sudut 1 dari 4 (kiri-atas objek referensi).", true);
  setStatus("Menandai titik…", "busy");
}

function snapPoint(point) {
  // Tempelkan titik ke sudut objek terdekat supaya kalibrasi perspektif
  // tidak meleset karena pembulatan koordinat mouse (penting untuk objek
  // yang jauh dari referensi).
  const threshold = Math.max(12, canvas.width / 55);
  let best = null;
  let bestDistance = threshold;
  for (const detection of state.detections) {
    for (const corner of detection.box) {
      const distance = Math.hypot(corner[0] - point.x, corner[1] - point.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = corner;
      }
    }
  }
  if (best) return [Number(best[0].toFixed(1)), Number(best[1].toFixed(1))];
  return [Number(point.x.toFixed(1)), Number(point.y.toFixed(1))];
}

function addPickPoint(point) {
  state.pickedPoints.push(snapPoint(point));
  const count = state.pickedPoints.length;
  if (count < 4) {
    const names = ["kiri-atas", "kanan-atas", "kanan-bawah", "kiri-bawah"];
    setHint(`Klik sudut ${count + 1} dari 4 (${names[count]}).`, true);
    return;
  }
  state.picking = null;
  canvas.classList.remove("pickable");
  el.btnPickPoints.textContent = "Tandai ulang 4 titik";
  el.pointsPicked.classList.remove("hidden");
  setHint("4 titik tersimpan. Isi ukuran referensi lalu tekan Terapkan.", true);
  setStatus("Titik siap", "idle");
}

async function applyPoints() {
  if (state.pickedPoints.length !== 4) {
    toast("Tandai 4 titik sudut terlebih dahulu.", "warn");
    return;
  }
  const widthCm = Number(el.ptCmW.value);
  const heightCm = Number(el.ptCmH.value);
  if (!(widthCm > 0) || !(heightCm > 0)) {
    toast("Isi lebar dan tinggi referensi (cm).", "warn");
    return;
  }
  const ok = await postCalibration({
    mode: "points",
    points: state.pickedPoints,
    frame: [canvas.width, canvas.height],
    cm_w: widthCm,
    cm_h: heightCm,
  });
  if (ok) {
    state.pickedPoints = [];
    el.pointsPicked.classList.add("hidden");
  }
}

async function applyManual() {
  const value = Number(el.manualPpc.value);
  if (!(value > 0)) {
    toast("Isi nilai piksel per cm.", "warn");
    return;
  }
  await postCalibration({ mode: "manual", px_per_cm: value });
}

async function resetCalibration() {
  try {
    const response = await fetch("/api/calibration", { method: "DELETE" });
    if (!response.ok) throw new Error(await readError(response));
    const data = await response.json();
    state.calibration = data.calibration;
    state.reference = null;
    renderCalibration();
    el.refPicked.classList.add("hidden");
    el.pointsPicked.classList.add("hidden");
    cancelPicking();
    toast("Kalibrasi dihapus. Pengukuran kembali ke piksel.", "ok");
    setHint("Kalibrasi dihapus.");
    if (state.source !== "webcam") await reanalyzeCurrent();
  } catch (error) {
    toast(escapeHtml(error.message), "error");
  }
}

/* -------------------------------------------------------------------------
 * Pengaturan deteksi
 * ---------------------------------------------------------------------- */

function collectSettings() {
  return {
    blur: Number(el.blurRange.value),
    threshold: state.thresholdMode === "manual" ? Number(el.thrRange.value) : null,
    min_area_ratio: Number(el.minAreaRange.value) / 100,
    max_objects: 12,
    reject_border: el.rejectBorder.checked,
  };
}

const pushSettings = debounce(async () => {
  try {
    const response = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(collectSettings()),
    });
    if (!response.ok) throw new Error(await readError(response));
    state.settings = await response.json();
    if (state.source !== "webcam") await reanalyzeCurrent();
  } catch (error) {
    toast(`Pengaturan gagal disimpan: ${escapeHtml(error.message)}`, "error");
  }
}, 350);

function applySettingsToUI(settings) {
  state.settings = settings;
  state.thresholdMode = settings.threshold === null || settings.threshold === undefined ? "auto" : "manual";
  $$("#thresholdSwitch button").forEach((button) => {
    button.classList.toggle("active", button.dataset.thr === state.thresholdMode);
  });
  el.thrField.classList.toggle("hidden", state.thresholdMode === "auto");
  el.detectTag.textContent = state.thresholdMode === "auto" ? "Otomatis" : "Manual";
  if (state.thresholdMode === "manual" && settings.threshold) {
    el.thrRange.value = String(settings.threshold);
    el.thrValue.textContent = Number(settings.threshold).toFixed(2);
  }
  const minAreaPercent = Math.max(0.02, Math.min(3, settings.min_area_ratio * 100));
  el.minAreaRange.value = String(minAreaPercent);
  el.minAreaValue.textContent = `${minAreaPercent.toFixed(2)}%`;
  el.blurRange.value = String(settings.blur);
  el.blurValue.textContent = String(settings.blur);
  el.rejectBorder.checked = Boolean(settings.reject_border);
}

/* -------------------------------------------------------------------------
 * Analisis gambar
 * ---------------------------------------------------------------------- */

async function analyzeImageBlob(blob, options = {}) {
  const silent = Boolean(options.silent);
  if (!silent) setStatus("Menganalisis…", "busy");
  try {
    const form = new FormData();
    form.append("file", blob, "frame.jpg");
    const response = await fetch("/api/analyze", { method: "POST", body: form });
    if (!response.ok) throw new Error(await readError(response));
    const result = await response.json();
    state.fps.count = 1;
    applyResult(result);
    if (!silent) {
      setStatus("Gambar dianalisis", "idle");
      if (!result.detections.length) {
        setHint(
          "Tidak ada objek terdeteksi. Coba naikkan sensitivitas atau turunkan area minimum."
        );
      }
    }
  } catch (error) {
    setStatus("Gagal", "error");
    toast(`Analisis gagal: ${escapeHtml(error.message)}`, "error");
  }
}

const VIDEO_PATTERN = /\.(mp4|m4v|webm|ogv|ogg|mov|avi|mkv)$/i;
const IMAGE_PATTERN = /\.(png|jpe?g|webp|bmp|gif|tiff?|heic|avif)$/i;

function waitForMetadata(element, timeout = 10000) {
  return new Promise((resolve, reject) => {
    if (element.readyState >= 1 && element.videoWidth) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timeout"));
    }, timeout);
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("format"));
    };
    function cleanup() {
      clearTimeout(timer);
      element.removeEventListener("loadedmetadata", onLoaded);
      element.removeEventListener("error", onError);
    }
    element.addEventListener("loadedmetadata", onLoaded);
    element.addEventListener("error", onError);
  });
}

/**
 * Sebagian berkas WebM (mis. hasil MediaRecorder) tidak menyimpan durasi di
 * header, sehingga `video.duration` bernilai Infinity dan seek bar tidak bisa
 * dipakai. Melompatkan currentTime ke nilai sangat besar memaksa browser
 * menghitung durasi; setelah itu posisi dikembalikan ke awal.
 */
function resolveVideoDuration(element, timeout = 4000) {
  if (Number.isFinite(element.duration) && element.duration > 0) {
    return Promise.resolve(element.duration);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      element.removeEventListener("timeupdate", check);
      element.removeEventListener("durationchange", check);
      element.removeEventListener("seeked", check);
      resolve(value);
    };
    const check = () => {
      if (Number.isFinite(element.duration) && element.duration > 0) {
        try {
          element.currentTime = 0;
        } catch (error) {
          /* abaikan */
        }
        finish(element.duration);
      }
    };
    const timer = setTimeout(() => {
      try {
        element.currentTime = 0;
      } catch (error) {
        /* abaikan */
      }
      finish(element.duration);
    }, timeout);

    element.addEventListener("timeupdate", check);
    element.addEventListener("durationchange", check);
    element.addEventListener("seeked", check);
    try {
      element.currentTime = 1e101;
    } catch (error) {
      finish(element.duration);
    }
  });
}

async function loadVideo(file) {
  await stopLive();
  clearVideo();

  state.source = "upload";
  state.uploadKind = "video";
  state.frameImage = null;
  state.sourceBlob = null;
  state.detections = [];
  state.selectedId = null;
  state.videoUrl = URL.createObjectURL(file);
  state.videoName = file.name;
  setFileName(file.name, "video");

  updateSourceUI();
  renderResults(true);
  renderDetail();
  setCanvasVisible(false);
  el.chipRes.textContent = "—";
  setStatus("Memuat video…", "busy");

  video.srcObject = null;
  video.src = state.videoUrl;
  video.loop = true;
  video.muted = true;
  video.playsInline = true;
  video.load();

  try {
    await waitForMetadata(video);
  } catch (error) {
    toast(
      "Video tidak dapat dibaca. Coba format MP4 (H.264) atau WebM.",
      "error"
    );
    setStatus("Gagal", "error");
    clearVideo();
    updateSourceUI();
    return;
  }

  await resolveVideoDuration(video);

  try {
    await video.play();
  } catch (error) {
    /* autoplay bisa diblokir; tombol Putar tetap tersedia */
  }

  state.running = !video.paused;
  if (state.running) {
    connectStreamSocket();
    setStatus("Video diputar", "live");
  } else {
    setStatus("Video siap", "idle");
  }
  updateSourceUI();
  el.chipVideo.classList.remove("hidden");
  el.videoControls.classList.remove("hidden");
  el.stageFrame.classList.add("video-mode");
  watchVideoLayout();
  syncVideoButtons();
  updateVideoUi(true);
  setHint(
    `Video "${file.name}" diputar berulang. Geser bilah waktu untuk mencari posisi.`,
    true
  );
}

async function toggleVideo() {
  if (state.uploadKind !== "video") return;
  if (video.paused) {
    try {
      await video.play();
    } catch (error) {
      toast("Video tidak dapat diputar. Coba format MP4 (H.264) atau WebM.", "error");
      return;
    }
    state.running = true;
    connectStreamSocket();
    setStatus("Video diputar", "live");
    setHint("Video diputar berulang. Klik objek untuk detail.");
  } else {
    video.pause();
    closeSocket();
    state.running = false;
    setStatus("Video dijeda", "idle");
    setHint("Video dijeda. Geser bilah waktu untuk pindah posisi, atau tekan Putar.", true);
  }
  syncVideoButtons();
  updateVideoUi(true);
  updateSourceUI();
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

function syncVideoButtons() {
  const playing = state.uploadKind === "video" && !video.paused;
  el.videoControls.classList.toggle("playing", playing);
  if (el.btnVideoPlay) {
    const label = playing ? "Jeda video" : "Putar video";
    el.btnVideoPlay.title = playing ? "Jeda" : "Putar";
    el.btnVideoPlay.setAttribute("aria-label", label);
  }
}

function positionVideoControls() {
  if (state.uploadKind !== "video") return;
  const frameRect = el.stageFrame.getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  if (!canvasRect.width) return;
  const barHeight = el.videoControls.offsetHeight || 48;
  const top = canvasRect.bottom - frameRect.top + 10;
  el.videoControls.style.left = `${canvasRect.left - frameRect.left}px`;
  el.videoControls.style.width = `${canvasRect.width}px`;
  el.videoControls.style.top = `${Math.min(top, frameRect.height - barHeight - 6)}px`;
  el.videoControls.style.bottom = "auto";
}

function watchVideoLayout() {
  if (!window.ResizeObserver) return;
  if (state.videoObserver) return;
  state.videoObserver = new ResizeObserver(() => positionVideoControls());
  state.videoObserver.observe(el.stageFrame);
  state.videoObserver.observe(canvas);
}

function updateVideoUi(force = false) {
  if (state.uploadKind !== "video") return;
  const now = performance.now();
  if (!force && now - state.videoTick < 100) return;
  state.videoTick = now;

  positionVideoControls();

  const duration = video.duration;
  const known = Number.isFinite(duration) && duration > 0;
  const ratio = known ? Math.min(1, Math.max(0, video.currentTime / duration)) : 0;
  const percent = `${(ratio * 100).toFixed(2)}%`;
  const timeText = `${formatTime(video.currentTime)} / ${known ? formatTime(duration) : "--:--"}`;

  el.videoSeekFill.style.width = percent;
  el.videoSeekThumb.style.left = percent;
  el.videoTime.textContent = timeText;
  el.chipVideo.textContent = timeText;
  el.videoSeek.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  el.videoSeek.setAttribute("aria-disabled", known ? "false" : "true");
  el.videoSeek.setAttribute(
    "aria-valuetext",
    known ? `${formatTime(video.currentTime)} dari ${formatTime(duration)}` : "Durasi belum diketahui"
  );
  el.videoSeek.classList.toggle("disabled", !known);
}

function seekRatioFromEvent(event) {
  const rect = el.videoSeek.getBoundingClientRect();
  if (!rect.width) return 0;
  const x = Math.min(Math.max(event.clientX - rect.left, 0), rect.width);
  return x / rect.width;
}

function applySeek(ratio) {
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  const target = Math.min(
    Math.max(ratio * video.duration, 0),
    Math.max(video.duration - 0.05, 0)
  );
  video.currentTime = target;
  updateVideoUi(true);
}

function ensureStreamSocket() {
  if (state.wsKind === "client" && state.ws && state.ws.readyState === WebSocket.OPEN) return;
  connectStreamSocket();
}

function finishSeek(pointerId) {
  if (!state.seeking) return;
  state.seeking = false;
  el.videoSeek.classList.remove("seeking");
  if (el.videoSeek.hasPointerCapture && el.videoSeek.hasPointerCapture(pointerId)) {
    el.videoSeek.releasePointerCapture(pointerId);
  }

  const resume = state.seekResume;
  state.seekResume = false;

  if (resume) {
    video.play().catch(() => {});
    state.running = true;
    ensureStreamSocket();
    setStatus("Video diputar", "live");
  } else {
    state.running = false;
    closeSocket();
    setStatus("Video dijeda", "idle");
    scheduleSeekRefresh();
  }
  syncVideoButtons();
  updateSourceUI();
}

function seekBy(seconds) {
  if (state.uploadKind !== "video" || !Number.isFinite(video.duration)) return;
  const target = Math.min(
    Math.max(video.currentTime + seconds, 0),
    Math.max(video.duration - 0.05, 0)
  );
  video.currentTime = target;
  updateVideoUi(true);
  if (video.paused) scheduleSeekRefresh();
}

function waitForSeek(element) {
  return new Promise((resolve) => {
    if (!element.seeking) {
      resolve();
      return;
    }
    const done = () => {
      element.removeEventListener("seeked", done);
      resolve();
    };
    element.addEventListener("seeked", done);
  });
}

const scheduleSeekRefresh = debounce(async () => {
  if (state.running || state.uploadKind !== "video") return;
  await waitForSeek(video);
  await refreshFromCurrentFrame();
}, 320);

async function refreshFromCurrentFrame() {
  const blob = await currentFrameBlob();
  if (blob) await analyzeImageBlob(blob, { silent: true });
}

async function loadFile(file) {
  if (!file) return;
  const isVideo =
    (file.type && file.type.startsWith("video/")) || VIDEO_PATTERN.test(file.name);
  const isImage =
    (file.type && file.type.startsWith("image/")) || IMAGE_PATTERN.test(file.name);

  if (isVideo) {
    await loadVideo(file);
    return;
  }
  if (!isImage) {
    toast("Berkas harus berupa gambar atau video.", "error");
    return;
  }

  await stopLive();
  clearVideo();
  state.source = "upload";
  state.uploadKind = "image";
  updateSourceUI();
  state.sourceBlob = file;
  setFileName(file.name, "image");

  const url = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(url);
    state.frameImage = image;
    state.detections = [];
    state.selectedId = null;
    syncCanvas(image.naturalWidth, image.naturalHeight);
    renderResults(true);
    renderDetail();
    setStatus("Gambar dimuat", "idle");
    setHint("Klik objek untuk detail, atau kalibrasi memakai objek yang ukurannya diketahui.");
    await analyzeImageBlob(file);
  } catch (error) {
    toast(escapeHtml(error.message), "error");
    setStatus("Gagal", "error");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadDemo() {
  await stopLive();
  clearVideo();
  state.source = "upload";
  state.uploadKind = "image";
  updateSourceUI();
  setFileName("Gambar contoh", "image");
  setStatus("Memuat contoh…", "busy");
  try {
    const response = await fetch("/api/demo");
    if (!response.ok) throw new Error(await readError(response));
    const blob = await response.blob();
    state.sourceBlob = blob;
    const url = URL.createObjectURL(blob);
    try {
      const image = await loadImageElement(url);
      state.frameImage = image;
      state.detections = [];
      state.selectedId = null;
      syncCanvas(image.naturalWidth, image.naturalHeight);
      renderResults(true);
      renderDetail();
    } finally {
      URL.revokeObjectURL(url);
    }
    setHint("Gambar contoh: kartu 19 × 8 cm, objek 10 × 5 cm dan 6 × 6 cm. Klik kartu lalu kalibrasi 19 × 8 cm.", true);
    await analyzeImageBlob(blob);
  } catch (error) {
    setStatus("Gagal", "error");
    toast(`Gagal memuat contoh: ${escapeHtml(error.message)}`, "error");
  }
}

/* -------------------------------------------------------------------------
 * Ekspor
 * ---------------------------------------------------------------------- */

function exportCsv() {
  if (!state.detections.length) {
    toast("Belum ada data untuk diekspor.", "warn");
    return;
  }
  const header = [
    "id",
    "panjang_cm",
    "lebar_cm",
    "luas_cm2",
    "keliling_cm",
    "panjang_px",
    "lebar_px",
    "luas_px",
    "sudut_deg",
    "pusat_x",
    "pusat_y",
    "solidity",
  ];
  const lines = [header.join(",")];
  for (const detection of state.detections) {
    const measured = detection.cm;
    lines.push(
      [
        detection.id,
        measured ? measured.long.toFixed(2) : "",
        measured ? measured.short.toFixed(2) : "",
        measured ? measured.area.toFixed(2) : "",
        measured ? measured.perimeter.toFixed(2) : "",
        detection.px.long.toFixed(1),
        detection.px.short.toFixed(1),
        detection.px.area.toFixed(1),
        detection.angle.toFixed(1),
        detection.center[0].toFixed(0),
        detection.center[1].toFixed(0),
        (detection.quality ? detection.quality.solidity : 0).toFixed(3),
      ].join(",")
    );
  }
  downloadBlob(
    new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }),
    `vision-measure-${timestamp()}.csv`
  );
  toast("Data diekspor ke CSV.", "ok");
}

async function copyResults() {
  if (!state.detections.length) {
    toast("Belum ada data untuk disalin.", "warn");
    return;
  }
  const unit = state.calibration.active ? "cm" : "px";
  const lines = state.detections.map((detection) => {
    const measured = detection.cm;
    const size = measured
      ? `${formatCm(measured.long)} x ${formatCm(measured.short)} cm`
      : `${detection.px.long.toFixed(0)} x ${detection.px.short.toFixed(0)} px`;
    return `#${detection.id}\t${size}\tsudut ${detection.angle.toFixed(1)}°`;
  });
  const text = `Vision Measure (${unit})\n${lines.join("\n")}`;
  try {
    await navigator.clipboard.writeText(text);
    toast("Hasil disalin ke clipboard.", "ok");
  } catch (error) {
    toast("Clipboard tidak tersedia. Gunakan Ekspor CSV.", "error");
  }
}

function saveSnapshot() {
  if (!state.canvasVisible) {
    toast("Belum ada gambar untuk disimpan.", "warn");
    return;
  }
  canvas.toBlob((blob) => {
    if (!blob) {
      toast("Gagal membuat gambar.", "error");
      return;
    }
    downloadBlob(blob, `vision-measure-${timestamp()}.png`);
    toast("Gambar beranotasi disimpan.", "ok");
  }, "image/png");
}

/* -------------------------------------------------------------------------
 * Event
 * ---------------------------------------------------------------------- */

function bindEvents() {
  el.btnStart.addEventListener("click", async () => {
    if (state.source === "upload" && state.uploadKind === "video") {
      await toggleVideo();
      return;
    }
    if (state.running) {
      await stopLive();
      return;
    }
    if (state.source === "webcam") await startWebcam();
    else if (state.source === "upload") el.fileInput.click();
    else await connectServer();
  });

  el.btnCapture.addEventListener("click", saveSnapshot);
  el.btnCsv.addEventListener("click", exportCsv);
  el.btnCopy.addEventListener("click", copyResults);
  el.btnDemo.addEventListener("click", loadDemo);
  if (el.btnTheme) el.btnTheme.addEventListener("click", toggleTheme);

  el.sourceSwitch.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-source]");
    if (button) setSource(button.dataset.source);
  });

  el.cameraSelect.addEventListener("change", async () => {
    if (state.running && state.source === "webcam") await startWebcam();
  });

  el.fileInput.addEventListener("change", async (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) await loadFile(file);
    event.target.value = "";
  });

  el.btnFileClear.addEventListener("click", resetUpload);

  window.addEventListener("resize", positionVideoControls);
  video.addEventListener("loadedmetadata", positionVideoControls);

  el.btnServerConnect.addEventListener("click", connectServer);

  el.thresholdSwitch.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-thr]");
    if (!button) return;
    state.thresholdMode = button.dataset.thr;
    $$("#thresholdSwitch button").forEach((item) => {
      item.classList.toggle("active", item.dataset.thr === state.thresholdMode);
    });
    el.thrField.classList.toggle("hidden", state.thresholdMode === "auto");
    el.detectTag.textContent = state.thresholdMode === "auto" ? "Otomatis" : "Manual";
    pushSettings();
  });

  el.thrRange.addEventListener("input", () => {
    el.thrValue.textContent = Number(el.thrRange.value).toFixed(2);
    pushSettings();
  });

  el.minAreaRange.addEventListener("input", () => {
    el.minAreaValue.textContent = `${Number(el.minAreaRange.value).toFixed(2)}%`;
    pushSettings();
  });

  el.blurRange.addEventListener("input", () => {
    el.blurValue.textContent = el.blurRange.value;
    pushSettings();
  });

  el.rejectBorder.addEventListener("change", pushSettings);

  el.showDims.addEventListener("change", () => {
    state.showDims = el.showDims.checked;
  });

  el.calTabs.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-tab]");
    if (!button) return;
    $$("#calTabs button").forEach((item) => item.classList.toggle("active", item === button));
    $$(".tab-body").forEach((panel) => {
      panel.classList.toggle("hidden", panel.dataset.panel !== button.dataset.tab);
    });
  });

  el.btnPickRef.addEventListener("click", () => {
    if (state.picking === "reference") {
      cancelPicking();
      setHint("Pemilihan referensi dibatalkan.");
      return;
    }
    if (!state.detections.length) {
      toast("Belum ada objek terdeteksi. Mulai kamera atau unggah gambar.", "warn");
      return;
    }
    cancelPicking();
    state.picking = "reference";
    canvas.classList.add("pickable");
    canvas.style.cursor = "crosshair";
    el.btnPickRef.textContent = "Batalkan pemilihan";
    setHint("Klik objek yang ukuran aslinya diketahui.", true);
  });

  el.btnApplyRef.addEventListener("click", applyReference);
  el.btnPickPoints.addEventListener("click", startPointPick);
  el.btnApplyPoints.addEventListener("click", applyPoints);
  el.btnApplyManual.addEventListener("click", applyManual);
  el.btnResetCal.addEventListener("click", resetCalibration);

  canvas.addEventListener("click", (event) => {
    if (!state.canvasVisible) return;
    const point = canvasPointFromEvent(event);

    if (state.picking === "points") {
      addPickPoint(point);
      return;
    }

    const detection = hitTest(point);

    if (state.picking === "reference") {
      if (!detection) {
        toast("Klik tepat di atas objek referensi.", "warn");
        return;
      }
      chooseReference(detection);
      return;
    }

    selectDetection(detection ? detection.id : null);
    if (!detection) setHint("Tidak ada objek pada titik itu.");
  });

  canvas.addEventListener("mousemove", (event) => {
    if (!state.canvasVisible) return;
    if (state.picking) {
      state.hoverId = null;
      canvas.style.cursor = "crosshair";
      return;
    }
    const detection = hitTest(canvasPointFromEvent(event));
    state.hoverId = detection ? detection.id : null;
    canvas.style.cursor = detection ? "pointer" : "default";
  });

  canvas.addEventListener("mouseleave", () => {
    state.hoverId = null;
    canvas.style.cursor = "default";
  });

  el.resultsBody.addEventListener("click", (event) => {
    const row = event.target.closest("tr[data-id]");
    if (row) selectDetection(Number(row.dataset.id));
  });

  if (el.btnVideoPlay) {
    el.btnVideoPlay.addEventListener("click", () => toggleVideo());
  }

  el.videoSeek.addEventListener("pointerdown", (event) => {
    if (state.uploadKind !== "video" || !Number.isFinite(video.duration)) return;
    event.preventDefault();
    state.seeking = true;
    state.seekResume = !video.paused;
    if (!video.paused) video.pause();
    el.videoSeek.classList.add("seeking");
    try {
      el.videoSeek.setPointerCapture(event.pointerId);
    } catch (error) {
      /* abaikan */
    }
    applySeek(seekRatioFromEvent(event));
    syncVideoButtons();
  });

  el.videoSeek.addEventListener("pointermove", (event) => {
    if (state.uploadKind !== "video" || !Number.isFinite(video.duration)) return;
    const ratio = seekRatioFromEvent(event);
    if (state.seeking) {
      applySeek(ratio);
      return;
    }
    el.videoSeekTip.textContent = formatTime(ratio * video.duration);
    el.videoSeekTip.style.left = `${(ratio * 100).toFixed(2)}%`;
    el.videoSeek.classList.add("hovering");
  });

  el.videoSeek.addEventListener("pointerup", (event) => finishSeek(event.pointerId));
  el.videoSeek.addEventListener("pointercancel", (event) => finishSeek(event.pointerId));
  el.videoSeek.addEventListener("pointerleave", () => {
    if (!state.seeking) el.videoSeek.classList.remove("hovering");
  });

  el.videoSeek.addEventListener("keydown", (event) => {
    if (state.uploadKind !== "video" || !Number.isFinite(video.duration)) return;
    const step = event.shiftKey ? 5 : 1;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      seekBy(step);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      seekBy(-step);
    } else if (event.key === "Home") {
      applySeek(0);
      if (video.paused) scheduleSeekRefresh();
    } else if (event.key === "End") {
      applySeek(0.999);
      if (video.paused) scheduleSeekRefresh();
    } else if (event.key === " " || event.key === "Enter") {
      toggleVideo();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  video.addEventListener("play", () => {
    syncVideoButtons();
    positionVideoControls();
  });
  video.addEventListener("pause", () => {
    syncVideoButtons();
    positionVideoControls();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.picking) {
      cancelPicking();
      setHint("Dibatalkan.");
      return;
    }
    if (state.uploadKind !== "video") return;

    const target = event.target;
    const tag = target && target.tagName ? target.tagName : "";
    if (
      tag === "INPUT" ||
      tag === "SELECT" ||
      tag === "TEXTAREA" ||
      tag === "BUTTON" ||
      (target && target.isContentEditable)
    ) {
      return;
    }

    if (event.code === "Space" || event.key === " ") {
      event.preventDefault();
      toggleVideo();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      seekBy(event.shiftKey ? 5 : 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekBy(event.shiftKey ? -5 : -1);
    }
  });

  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", refreshCameraList);
  }

  video.addEventListener("error", () => {
    if (state.uploadKind === "video" && state.videoUrl) {
      state.running = false;
      updateSourceUI();
      setStatus("Video gagal diputar", "error");
      toast("Format video tidak didukung browser. Gunakan MP4 (H.264) atau WebM.", "error");
    }
  });
}

function hitTest(point) {
  const candidates = [...state.detections].sort((a, b) => a.px.area - b.px.area);
  for (const detection of candidates) {
    if (detection.contour && pointInPolygon(point, detection.contour)) return detection;
    if (pointInPolygon(point, detection.box)) return detection;
  }
  return null;
}

/* -------------------------------------------------------------------------
 * Inisialisasi
 * ---------------------------------------------------------------------- */

async function loadInitialState() {
  try {
    const settings = await fetch("/api/settings").then((response) => response.json());
    applySettingsToUI(settings);
  } catch (error) {
    /* pakai nilai default */
  }
  try {
    const calibration = await fetch("/api/calibration").then((response) => response.json());
    state.calibration = calibration;
    renderCalibration();
  } catch (error) {
    /* pakai nilai default */
  }
}

async function init() {
  bindEvents();
  applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  watchSystemTheme();
  renderResults(true);
  renderDetail();
  renderCalibration();
  await loadInitialState();
  await refreshCameraList();

  const params = new URLSearchParams(location.search);
  if (params.has("demo")) {
    await loadDemo();
  } else if (params.has("autostart")) {
    await startWebcam();
  } else {
    setHint("Mulai kamera, unggah gambar, atau muat contoh.");
  }

  requestAnimationFrame(loop);
}

init();
