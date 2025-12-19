export function createOverlay(overlayEl, videoEl, { idleMs = 1800 } = {}) {
  let timer = null;

  function show() {
    overlayEl.classList.add("is-visible");
    overlayEl.setAttribute("aria-hidden", "false");
    resetIdle();
  }

  function hide() {
    // 停止中は出しっぱなし（迷子防止）
    if (videoEl.paused) return;
    overlayEl.classList.remove("is-visible");
    overlayEl.setAttribute("aria-hidden", "true");
    clearIdle();
  }

  function clearIdle() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function resetIdle() {
    clearIdle();
    timer = setTimeout(hide, idleMs);
  }

  function poke() {
    show();
  }

  // 公開API
  return { show, hide, resetIdle, poke };
}
