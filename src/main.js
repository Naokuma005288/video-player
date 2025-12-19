import { createPlayer } from "./player.js";
import { createOverlay } from "./ui/overlay.js";
import { wireControls } from "./ui/controls.js";
import { createSubtitleEngine } from "./subtitles/engine.js";

const videoEl = document.getElementById("video");
const overlayEl = document.getElementById("overlay");
const subOverlayEl = document.getElementById("subOverlay");
const appEl = document.getElementById("app");

const els = {
  btnPlay: document.getElementById("btnPlay"),
  btnMute: document.getElementById("btnMute"),
  btnFs: document.getElementById("btnFs"),
  btnOpen: document.getElementById("btnOpen"),
  btnCC: document.getElementById("btnCC"),

  seek: document.getElementById("seek"),
  time: document.getElementById("time"),
  vol: document.getElementById("vol"),
  speed: document.getElementById("speed"),

  file: document.getElementById("file"),
  subFile: document.getElementById("subFile"),

  ccPanel: document.getElementById("ccPanel"),
  btnSubToggle: document.getElementById("btnSubToggle"),
  btnSubLoad: document.getElementById("btnSubLoad"),
  subTrack: document.getElementById("subTrack"),
  subMode: document.getElementById("subMode"),

  subPosV: document.getElementById("subPosV"),
  subPosH: document.getElementById("subPosH"),

  subSize: document.getElementById("subSize"),
  subDelayMinus: document.getElementById("subDelayMinus"),
  subDelayPlus: document.getElementById("subDelayPlus"),
  subDelayReset: document.getElementById("subDelayReset"),
  subDelayValue: document.getElementById("subDelayValue"),

  subSearch: document.getElementById("subSearch"),
  subPrev: document.getElementById("subPrev"),
  subNext: document.getElementById("subNext"),
  subMatchInfo: document.getElementById("subMatchInfo"),
};

const player = createPlayer(videoEl);
const overlay = createOverlay(overlayEl, videoEl, { idleMs: 1800 });
const subtitles = createSubtitleEngine(videoEl, { overlayEl: subOverlayEl });

// 触れたら出す（PC/スマホ）
const poke = () => overlay.poke();
["pointermove", "pointerdown", "click", "touchstart"].forEach((ev) => {
  window.addEventListener(ev, poke, { passive: true });
});

// ダブルクリックでフルスク（PC）
window.addEventListener("dblclick", async () => {
  overlay.poke();
  if (!document.fullscreenElement) {
    await videoEl.parentElement.requestFullscreen?.();
  } else {
    await document.exitFullscreen?.();
  }
});

// キーボード（v0.5）
window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  const isInput = e.target?.tagName === "INPUT" || e.target?.tagName === "SELECT" || e.target?.tagName === "TEXTAREA";
  if (isInput) return;

  const hit = () => { overlay.show(); overlay.resetIdle(); };

  if (k === "c") {
    e.preventDefault();
    hit();
    els.ccPanel?.classList.toggle("is-open");
    return;
  }

  if (k === " " || k === "k") { e.preventDefault(); hit(); player.togglePlay(); }
  else if (k === "arrowleft") { e.preventDefault(); hit(); player.seekTo(videoEl.currentTime - (e.shiftKey ? 10 : 5)); }
  else if (k === "arrowright") { e.preventDefault(); hit(); player.seekTo(videoEl.currentTime + (e.shiftKey ? 10 : 5)); }
  else if (k === "arrowup") { e.preventDefault(); hit(); player.setVolume(Math.min(1, videoEl.volume + 0.05)); }
  else if (k === "arrowdown") { e.preventDefault(); hit(); player.setVolume(Math.max(0, videoEl.volume - 0.05)); }
  else if (k === "m") { e.preventDefault(); hit(); player.toggleMute(); }
  else if (k === "f") { e.preventDefault(); hit(); document.fullscreenElement ? document.exitFullscreen?.() : videoEl.parentElement.requestFullscreen?.(); }
  else if (k === "o") { e.preventDefault(); hit(); els.file.click(); }
  else if (k === "[") { e.preventDefault(); hit(); videoEl.playbackRate = Math.max(0.25, videoEl.playbackRate - 0.25); els.speed.value = String(videoEl.playbackRate); }
  else if (k === "]") { e.preventDefault(); hit(); videoEl.playbackRate = Math.min(4, videoEl.playbackRate + 0.25); els.speed.value = String(videoEl.playbackRate); }
});

// ドラッグ&ドロップ（動画/字幕）
function extOf(name=""){
  const n = name.toLowerCase();
  const i = n.lastIndexOf(".");
  return i >= 0 ? n.slice(i+1) : "";
}
function isSubtitleExt(ext){
  return ext === "vtt" || ext === "webvtt" || ext === "srt" || ext === "ass" || ext === "ssa";
}
function isVideoFile(file){
  return (file?.type || "").startsWith("video/");
}

appEl.addEventListener("dragover", (e) => {
  e.preventDefault();
});
appEl.addEventListener("drop", async (e) => {
  e.preventDefault();
  overlay.show();

  const files = Array.from(e.dataTransfer?.files || []);
  if (!files.length) return;

  // 1) 動画があれば優先
  const vid = files.find(isVideoFile);
  if (vid){
    player.loadFile(vid);
    videoEl.play().catch(()=>{});
  }

  // 2) 字幕ファイル全部追加
  const subs = files.filter(f => isSubtitleExt(extOf(f.name)));
  for (const f of subs){
    const res = await subtitles.addTrackFromFile(f);
    if (res?.ok){
      subtitles.setEnabled(true);
    }
  }

  window.dispatchEvent(new CustomEvent("subtitles:tracksChanged"));
});

wireControls({ videoEl, overlay, player, subtitles, els });

// 初期はUI出しておく
overlay.show();
