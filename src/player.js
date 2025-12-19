export function createPlayer(videoEl) {
  let objectUrl = null;

  function loadFile(file) {
    if (!file) return;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(file);
    videoEl.src = objectUrl;
    videoEl.load();
  }

  function togglePlay() {
    if (videoEl.paused) return videoEl.play();
    videoEl.pause();
  }

  function seekTo(timeSec) {
    if (!Number.isFinite(timeSec)) return;
    videoEl.currentTime = Math.max(0, Math.min(videoEl.duration || Infinity, timeSec));
  }

  function setVolume(v01) {
    videoEl.volume = Math.max(0, Math.min(1, v01));
    if (videoEl.volume > 0 && videoEl.muted) videoEl.muted = false;
  }

  function toggleMute() {
    videoEl.muted = !videoEl.muted;
  }

  function setSpeed(rate) {
    videoEl.playbackRate = rate;
  }

  return { loadFile, togglePlay, seekTo, setVolume, toggleMute, setSpeed };
}
