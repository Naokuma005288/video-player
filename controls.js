// controls.js (ESM)
// UI + player controls + subtitles integration

import { createSubtitleEngine } from "./src/subtitles/engine.js";

const $ = (id) => document.getElementById(id);

const player = $("player");
const video = $("video");

const ui = $("ui");
const controlsBar = $("controlsBar");
const topHint = $("topHint");

const btnPlay = $("btnPlay");
const btnOpenVideo = $("btnOpenVideo");
const btnOpenSub = $("btnOpenSub");
const btnFull = $("btnFull");
const btnSettings = $("btnSettings");

const seek = $("seek");
const timeText = $("timeText");
const curTimeLabel = $("curTimeLabel");
const durTimeLabel = $("durTimeLabel");

const selSpeed = $("selSpeed");
const mediaLabel = $("mediaLabel");

const drawer = $("drawer");
const btnCloseDrawer = $("btnCloseDrawer");
const chkSubEnabled = $("chkSubEnabled");
const selSubMode = $("selSubMode");
const rngDelay = $("rngDelay");
const delayVal = $("delayVal");
const selPosV = $("selPosV");
const selPosH = $("selPosH");
const trackList = $("trackList");
const btnSubOff = $("btnSubOff");
const btnReloadTracks = $("btnReloadTracks");

const dropOverlay = $("dropOverlay");
const fileVideo = $("fileVideo");
const fileSub = $("fileSub");

const PLAY_SVG =
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`;
const PAUSE_SVG =
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>`;

function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }

function formatTime(sec){
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2,"0")}:${String(ss).padStart(2,"0")}`;
  return `${m}:${String(ss).padStart(2,"0")}`;
}

function setUiShow(v){
  ui.classList.toggle("ui-show", !!v);
}
function isUiShown(){
  return ui.classList.contains("ui-show");
}

let uiHideTimer = null;
function clearUiTimer(){
  if (uiHideTimer){
    clearTimeout(uiHideTimer);
    uiHideTimer = null;
  }
}

function isDrawerOpen(){
  return drawer.classList.contains("open");
}

function showUI({ pin = false } = {}){
  setUiShow(true);
  clearUiTimer();
  if (!pin && !isDrawerOpen() && !video.paused){
    uiHideTimer = setTimeout(() => setUiShow(false), 2200);
  }
}

function hideUI(){
  clearUiTimer();
  if (!isDrawerOpen()) setUiShow(false);
}

function toggleDrawer(force){
  const next = (force == null) ? !isDrawerOpen() : !!force;
  drawer.classList.toggle("open", next);
  if (next) showUI({ pin:true });
  else showUI({ pin:false });
}

function updateBottomGapVar(){
  const h = controlsBar.getBoundingClientRect().height || 86;
  document.documentElement.style.setProperty("--sub-bottom-gap", `${Math.round(h)}px`);
}

function setPlayIcon(){
  btnPlay.innerHTML = video.paused ? PLAY_SVG : PAUSE_SVG;
}

function updateTimeUI(){
  const cur = video.currentTime || 0;
  const dur = video.duration || 0;
  const t = `${formatTime(cur)} / ${Number.isFinite(dur) ? formatTime(dur) : "0:00"}`;
  timeText.textContent = t;

  curTimeLabel.textContent = formatTime(cur);
  durTimeLabel.textContent = Number.isFinite(dur) ? formatTime(dur) : "0:00";
}

let isDraggingSeek = false;
let seekRaf = 0;
function setSeekFromVideo(){
  const dur = video.duration;
  if (!Number.isFinite(dur) || dur <= 0){
    seek.value = "0";
    return;
  }
  const v = Math.round((video.currentTime / dur) * 1000);
  seek.value = String(clamp(v, 0, 1000));
}

function applySeekValueToVideo(){
  const dur = video.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;
  const v = Number(seek.value) / 1000;
  const t = clamp(v, 0, 1) * dur;
  video.currentTime = t;
}

function extOf(name){
  const s = (name || "").toLowerCase();
  const i = s.lastIndexOf(".");
  return i >= 0 ? s.slice(i+1) : "";
}

function isSubtitleFile(file){
  const e = extOf(file?.name || "");
  return e === "srt" || e === "ass" || e === "ssa" || e === "vtt" || e === "webvtt";
}

function isVideoFile(file){
  const t = file?.type || "";
  return t.startsWith("video/");
}

let currentVideoUrl = null;
function revokeVideoUrl(){
  if (currentVideoUrl){
    URL.revokeObjectURL(currentVideoUrl);
    currentVideoUrl = null;
  }
}

function loadVideoFile(file){
  if (!file) return;
  revokeVideoUrl();
  currentVideoUrl = URL.createObjectURL(file);
  video.src = currentVideoUrl;
  video.load();
  mediaLabel.textContent = file.name || "Video loaded";
  showUI({ pin:true });
}

function openFilePicker(input){
  try{ input.value = ""; }catch{}
  input.click();
}

/* ========= Subtitle Engine ========= */
const subEngine = createSubtitleEngine(video, { overlayEl: $("subOverlay") });

function refreshTrackList(){
  const tracks = subEngine.listTracks();
  const active = subEngine.getActiveTrackId();

  trackList.innerHTML = "";

  if (!tracks.length){
    const empty = document.createElement("div");
    empty.className = "label";
    empty.textContent = "まだ字幕トラックがありません（右上の字幕ボタン or ドロップで追加）";
    trackList.appendChild(empty);
    return;
  }

  for (const t of tracks){
    const item = document.createElement("div");
    item.className = "trackItem";
    item.dataset.id = t.id;

    const meta = document.createElement("div");
    meta.className = "meta";

    const name = document.createElement("div");
    name.className = "name";
    name.textContent = t.name;

    const sub = document.createElement("div");
    sub.className = "sub";
    const on = (t.id === active) ? "ON" : "OFF";
    sub.textContent = `${on} • ${t.kind.toUpperCase()} • ${t.count} cues`;

    meta.appendChild(name);
    meta.appendChild(sub);

    const btn = document.createElement("button");
    btn.className = "btn";
    btn.textContent = (t.id === active) ? "使用中" : "使う";
    btn.addEventListener("click", () => {
      subEngine.setActiveTrack(t.id);
      refreshTrackList();
      showUI({ pin:true });
    });

    item.appendChild(meta);
    item.appendChild(btn);
    trackList.appendChild(item);
  }
}

function syncSubtitleUI(){
  chkSubEnabled.checked = subEngine.getEnabled();
  selSubMode.value = subEngine.getMode();
  rngDelay.value = String(subEngine.getDelaySec());
  delayVal.textContent = Number(subEngine.getDelaySec()).toFixed(2);
  refreshTrackList();
}

async function addSubtitleFile(file){
  if (!file) return;
  showUI({ pin:true });
  mediaLabel.textContent = `字幕追加中: ${file.name}`;

  const res = await subEngine.addTrackFromFile(file);
  if (!res?.ok){
    mediaLabel.textContent = `字幕読込失敗: ${file.name}`;
    refreshTrackList();
    return;
  }

  mediaLabel.textContent = `字幕: ${res.name}`;
  refreshTrackList();
}

/* ========= UI events ========= */

function togglePlay(){
  if (!video.src){
    openFilePicker(fileVideo);
    return;
  }
  if (video.paused) video.play().catch(()=>{});
  else video.pause();
}

btnPlay.addEventListener("click", () => {
  togglePlay();
  showUI({ pin:true });
});

btnOpenVideo.addEventListener("click", () => {
  openFilePicker(fileVideo);
  showUI({ pin:true });
});

btnOpenSub.addEventListener("click", () => {
  openFilePicker(fileSub);
  showUI({ pin:true });
});

btnFull.addEventListener("click", async () => {
  try{
    if (!document.fullscreenElement){
      await player.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  }catch{}
  showUI({ pin:true });
});

btnSettings.addEventListener("click", () => toggleDrawer());
btnCloseDrawer.addEventListener("click", () => toggleDrawer(false));

chkSubEnabled.addEventListener("change", () => {
  subEngine.setEnabled(chkSubEnabled.checked);
  showUI({ pin:true });
});

selSubMode.addEventListener("change", () => {
  subEngine.setMode(selSubMode.value);
  showUI({ pin:true });
});

rngDelay.addEventListener("input", () => {
  const v = Number(rngDelay.value) || 0;
  delayVal.textContent = v.toFixed(2);
  subEngine.setDelaySec(v);
});

selPosV.addEventListener("change", () => {
  subEngine.setUserPosition(selPosV.value, selPosH.value);
  showUI({ pin:true });
});
selPosH.addEventListener("change", () => {
  subEngine.setUserPosition(selPosV.value, selPosH.value);
  showUI({ pin:true });
});

btnSubOff.addEventListener("click", () => {
  subEngine.setActiveTrack(null);
  refreshTrackList();
  showUI({ pin:true });
});

btnReloadTracks.addEventListener("click", () => {
  refreshTrackList();
  showUI({ pin:true });
});

selSpeed.addEventListener("change", () => {
  const rate = Number(selSpeed.value) || 1;
  video.playbackRate = rate;
  showUI({ pin:true });
});

fileVideo.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (f) loadVideoFile(f);
});

fileSub.addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  if (f) await addSubtitleFile(f);
});

video.addEventListener("loadedmetadata", () => {
  updateTimeUI();
  setSeekFromVideo();
  setPlayIcon();
  updateBottomGapVar();
  showUI({ pin:true });
});

video.addEventListener("durationchange", () => {
  updateTimeUI();
  setSeekFromVideo();
});

video.addEventListener("timeupdate", () => {
  if (!isDraggingSeek){
    updateTimeUI();
    setSeekFromVideo();
  }
});

video.addEventListener("play", () => {
  setPlayIcon();
  showUI({ pin:false });
});

video.addEventListener("pause", () => {
  setPlayIcon();
  showUI({ pin:true });
});

video.addEventListener("ratechange", () => {
  const r = video.playbackRate || 1;
  const opts = [...selSpeed.options].map(o => Number(o.value));
  let best = 1, bestD = Infinity;
  for (const v of opts){
    const d = Math.abs(v - r);
    if (d < bestD){ bestD = d; best = v; }
  }
  selSpeed.value = String(best);
});

seek.addEventListener("pointerdown", () => {
  isDraggingSeek = true;
  showUI({ pin:true });
});

seek.addEventListener("input", () => {
  if (!isDraggingSeek) return;
  const dur = video.duration;
  if (Number.isFinite(dur) && dur > 0){
    const v = Number(seek.value) / 1000;
    const t = clamp(v, 0, 1) * dur;
    curTimeLabel.textContent = formatTime(t);
    timeText.textContent = `${formatTime(t)} / ${formatTime(dur)}`;
  }
  if (seekRaf) return;
  seekRaf = requestAnimationFrame(() => {
    seekRaf = 0;
    applySeekValueToVideo();
  });
});

seek.addEventListener("pointerup", () => {
  isDraggingSeek = false;
  applySeekValueToVideo();
  showUI({ pin:false });
});

seek.addEventListener("keydown", (e) => {
  if (e.code === "Space") e.stopPropagation();
});

/* ========= Pointer UX ========= */
function onAnyPointer(){
  showUI({ pin:false });
}
player.addEventListener("pointermove", onAnyPointer);
player.addEventListener("pointerdown", onAnyPointer);

player.addEventListener("dblclick", async () => {
  try{
    if (!document.fullscreenElement) await player.requestFullscreen();
    else await document.exitFullscreen();
  }catch{}
  showUI({ pin:true });
});

/* ========= Drop handling ========= */
let dragDepth = 0;

function setDropOn(v){
  dropOverlay.classList.toggle("on", !!v);
  dropOverlay.setAttribute("aria-hidden", v ? "false" : "true");
}

window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth++;
  setDropOn(true);
  showUI({ pin:true });
});
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  setDropOn(true);
});
window.addEventListener("dragleave", (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) setDropOn(false);
});
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  setDropOn(false);

  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;

  const vids = files.filter(isVideoFile);
  const subs = files.filter(isSubtitleFile);

  if (vids[0]) loadVideoFile(vids[0]);
  for (const s of subs) await addSubtitleFile(s);

  showUI({ pin:true });
});

/* ========= Keyboard shortcuts ========= */
function isTypingTarget(el){
  const t = (el?.tagName || "").toLowerCase();
  return t === "input" || t === "textarea" || t === "select" || el?.isContentEditable;
}

document.addEventListener("keydown", async (e) => {
  if (isTypingTarget(document.activeElement)) return;

  if (e.code === "Space"){
    e.preventDefault();
    togglePlay();
    showUI({ pin:true });
    return;
  }

  if (e.key === "f" || e.key === "F"){
    e.preventDefault();
    try{
      if (!document.fullscreenElement) await player.requestFullscreen();
      else await document.exitFullscreen();
    }catch{}
    showUI({ pin:true });
    return;
  }

  if (e.key === "," ){
    e.preventDefault();
    toggleDrawer();
    return;
  }

  if (e.key === "Escape"){
    e.preventDefault();
    if (isDrawerOpen()) toggleDrawer(false);
    else hideUI();
    return;
  }

  if (e.key === "ArrowLeft" || e.key === "ArrowRight"){
    e.preventDefault();
    const step = e.shiftKey ? 10 : 5;
    const dir = (e.key === "ArrowLeft") ? -1 : 1;
    video.currentTime = Math.max(0, (video.currentTime || 0) + dir * step);
    showUI({ pin:true });
    return;
  }

  if (e.key === "ArrowUp" || e.key === "ArrowDown"){
    e.preventDefault();
    const step = e.shiftKey ? 0.1 : 0.05;
    const dir = (e.key === "ArrowUp") ? 1 : -1;
    video.volume = clamp((video.volume ?? 1) + dir * step, 0, 1);
    showUI({ pin:true });
  }
});

/* ========= Resize ========= */
window.addEventListener("resize", () => {
  updateBottomGapVar();
  showUI({ pin:false });
});

/* ========= Init ========= */
(function init(){
  setUiShow(false);
  setPlayIcon();
  updateTimeUI();
  updateBottomGapVar();

  syncSubtitleUI();

  window.addEventListener("subtitles:tracksChanged", () => {
    refreshTrackList();
    syncSubtitleUI();
  });

  setTimeout(() => showUI({ pin:true }), 140);
  setTimeout(() => showUI({ pin:false }), 1200);
})();

/* ========= Cleanup ========= */
window.addEventListener("beforeunload", () => {
  try{ subEngine.destroy(); }catch{}
  revokeVideoUrl();
});
