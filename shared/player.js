// iPhone 单手精听控制台组件（v5.6：明确 4 档一键语速条防 iOS 回弹 1x + 默认单次播完停 + 循环 1.2s 呼吸停顿 + 重播本句）
import { fmtClock, resolveAudioUrl } from "./config.js";

const SPEEDS = [0.75, 0.85, 1.0, 1.15];
const LOOP_GAP_MS = 1200;

export function createAudioDeck(container, { onPlayCount, onEnded, defaultRate = 1.0, compact = false } = {}) {
  const audio = document.createElement("audio");
  audio.preload = "metadata";
  audio.playsInline = true;
  audio.setAttribute("playsinline", "");
  audio.style.display = "none";

  let rateIdx = Math.max(0, SPEEDS.indexOf(Number(defaultRate)));
  let looping = false;
  let segStart = null;
  let segEnd = null;
  let playCount = 0;
  let hasCountedCurrentPlay = false;
  let loopTimer = null;
  let finishedOnce = false;

  const speedLabel = (r) => (r === 1 ? "1.0x" : `${r}x`);

  container.innerHTML = `
    <div class="player-deck">
      <div class="player-progress">
        <span class="tabular p-cur">00:00</span>
        <input class="player-range" type="range" min="0" max="1000" value="0" aria-label="音频进度">
        <span class="tabular p-dur">00:00</span>
      </div>
      <div class="player-controls">
        <button type="button" class="p-btn p-back" title="回退 3 秒">↺ 3s</button>
        <button type="button" class="p-btn p-loop" title="切换单次播放或循环复听">单次</button>
        <button type="button" class="p-btn play p-play" title="播放或暂停">▶</button>
        <button type="button" class="p-btn p-replay" title="从头重播本句/本段">↻ 重播</button>
        <button type="button" class="p-btn p-fwd" title="快进 3 秒">3s ↻</button>
      </div>
      <div class="player-speed-bar">
        <div class="player-speed-pills" role="group" aria-label="播放语速">
          ${SPEEDS.map((r, i) => `<button type="button" class="p-spd-pill${i === rateIdx ? " active" : ""}" data-spd-idx="${i}">${speedLabel(r)}</button>`).join("")}
        </div>
        <span class="p-state-pill p-status">${compact ? "单次播完停" : "播放 0 次"}</span>
      </div>
    </div>`;
  container.appendChild(audio);

  const curEl = container.querySelector(".p-cur");
  const durEl = container.querySelector(".p-dur");
  const rangeEl = container.querySelector(".player-range");
  const playBtn = container.querySelector(".p-play");
  const loopBtn = container.querySelector(".p-loop");
  const replayBtn = container.querySelector(".p-replay");
  const backBtn = container.querySelector(".p-back");
  const fwdBtn = container.querySelector(".p-fwd");
  const statusEl = container.querySelector(".p-status");
  const speedBtns = [...container.querySelectorAll(".p-spd-pill")];

  let seeking = false;

  function clearLoopTimer() {
    if (loopTimer) {
      clearTimeout(loopTimer);
      loopTimer = null;
    }
  }

  function applyRate() {
    const target = SPEEDS[rateIdx];
    try {
      audio.defaultPlaybackRate = target;
      if (Math.abs(audio.playbackRate - target) > 0.001) {
        audio.playbackRate = target;
      }
    } catch {}
    speedBtns.forEach((b, i) => b.classList.toggle("active", i === rateIdx));
  }

  function syncStatus(text, isDone = false) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.classList.toggle("done", !!isDone);
  }

  function syncLoopUI() {
    loopBtn.classList.toggle("active", looping);
    loopBtn.textContent = looping ? "🔁 循环" : "单次";
  }

  function updateTimeUI() {
    const start = segStart ?? 0;
    const dur = segEnd != null ? Math.max(0.1, segEnd - start) : (Number.isFinite(audio.duration) ? audio.duration : 0);
    const cur = Math.max(0, audio.currentTime - start);
    curEl.textContent = fmtClock(cur);
    durEl.textContent = fmtClock(dur);
    if (!seeking && dur > 0) {
      rangeEl.value = String(Math.min(1000, Math.round((cur / dur) * 1000)));
    }
  }

  function handleSegmentFinish() {
    clearLoopTimer();
    audio.pause();
    hasCountedCurrentPlay = false;
    finishedOnce = true;
    if (looping) {
      playBtn.textContent = "⏸";
      syncStatus(`🔁 停顿复播 (${speedLabel(SPEEDS[rateIdx])})`);
      loopTimer = setTimeout(() => {
        loopTimer = null;
        if (!looping) return;
        audio.currentTime = segStart ?? 0;
        applyRate();
        audio.play().catch(() => { playBtn.textContent = "▶"; });
      }, LOOP_GAP_MS);
    } else {
      playBtn.textContent = "▶";
      syncStatus(`✅ 已播完 (${playCount}次)`, true);
      if (onEnded) onEnded();
    }
  }

  applyRate();
  syncLoopUI();

  audio.addEventListener("loadedmetadata", () => {
    applyRate();
    updateTimeUI();
  });
  audio.addEventListener("playing", applyRate);
  audio.addEventListener("seeked", applyRate);
  audio.addEventListener("ratechange", () => {
    const target = SPEEDS[rateIdx];
    if (Math.abs(audio.playbackRate - target) > 0.01) {
      try { audio.playbackRate = target; } catch {}
    }
  });

  audio.addEventListener("timeupdate", () => {
    if (segEnd != null && !audio.paused && audio.currentTime >= segEnd - 0.05) {
      handleSegmentFinish();
      return;
    }
    updateTimeUI();
  });

  audio.addEventListener("play", () => {
    clearLoopTimer();
    playBtn.textContent = "⏸";
    applyRate();
    if (!hasCountedCurrentPlay) {
      hasCountedCurrentPlay = true;
      playCount++;
      if (onPlayCount) onPlayCount(playCount);
    }
    syncStatus(looping ? `🔁 循环中 · ${playCount}次` : `播放第 ${playCount} 次`, false);
  });

  audio.addEventListener("pause", () => {
    if (!loopTimer) playBtn.textContent = "▶";
  });

  audio.addEventListener("ended", () => {
    handleSegmentFinish();
  });

  playBtn.onclick = () => {
    if (loopTimer) {
      clearLoopTimer();
      playBtn.textContent = "▶";
      syncStatus("已暂停");
      return;
    }
    if (audio.paused) {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const atSegEnd = segEnd != null && audio.currentTime >= segEnd - 0.12;
      const atFileEnd = segEnd == null && dur > 0 && audio.currentTime >= dur - 0.12;
      if (finishedOnce || atSegEnd || atFileEnd || (segStart != null && audio.currentTime < segStart)) {
        audio.currentTime = segStart ?? 0;
        finishedOnce = false;
      }
      applyRate();
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  };

  replayBtn.onclick = () => {
    clearLoopTimer();
    finishedOnce = false;
    hasCountedCurrentPlay = false;
    audio.currentTime = segStart ?? 0;
    applyRate();
    updateTimeUI();
    audio.play().catch(() => {});
  };

  backBtn.onclick = () => {
    clearLoopTimer();
    finishedOnce = false;
    const floor = segStart ?? 0;
    audio.currentTime = Math.max(floor, audio.currentTime - 3);
    applyRate();
    updateTimeUI();
    if (audio.paused) audio.play().catch(() => {});
  };

  fwdBtn.onclick = () => {
    clearLoopTimer();
    const ceil = segEnd ?? (Number.isFinite(audio.duration) ? audio.duration : audio.currentTime + 3);
    audio.currentTime = Math.min(ceil, audio.currentTime + 3);
    applyRate();
    updateTimeUI();
  };

  loopBtn.onclick = () => {
    looping = !looping;
    if (!looping) clearLoopTimer();
    syncLoopUI();
    syncStatus(looping ? "🔁 循环已开（播完停1.2s重播）" : "单次播完停");
  };

  speedBtns.forEach((b) => {
    b.onclick = () => {
      const idx = Number(b.dataset.spdIdx);
      if (!Number.isFinite(idx) || idx < 0 || idx >= SPEEDS.length) return;
      rateIdx = idx;
      applyRate();
      syncStatus(`语速 ${speedLabel(SPEEDS[rateIdx])}`);
    };
  });

  rangeEl.addEventListener("input", () => {
    seeking = true;
    const start = segStart ?? 0;
    const dur = segEnd != null ? Math.max(0.1, segEnd - start) : (Number.isFinite(audio.duration) ? audio.duration : 0);
    if (dur > 0) {
      curEl.textContent = fmtClock((Number(rangeEl.value) / 1000) * dur);
    }
  });

  rangeEl.addEventListener("change", () => {
    clearLoopTimer();
    finishedOnce = false;
    const start = segStart ?? 0;
    const dur = segEnd != null ? Math.max(0.1, segEnd - start) : (Number.isFinite(audio.duration) ? audio.duration : 0);
    if (dur > 0) {
      audio.currentTime = start + (Number(rangeEl.value) / 1000) * dur;
    }
    applyRate();
    seeking = false;
  });

  return {
    audio,
    setSource(url, { start = null, end = null, resetCount = true, resetLoop = false } = {}) {
      clearLoopTimer();
      audio.pause();
      segStart = start;
      segEnd = end;
      finishedOnce = false;
      if (resetLoop) {
        looping = false;
        syncLoopUI();
      }
      const resolved = resolveAudioUrl(url);
      if (audio.src !== resolved && resolved) {
        audio.src = resolved;
        audio.load();
      }
      if (start != null) {
        try { audio.currentTime = start; } catch {}
      }
      applyRate();
      if (resetCount) {
        playCount = 0;
        hasCountedCurrentPlay = false;
      }
      playBtn.textContent = "▶";
      syncStatus(looping ? "🔁 循环已开" : (compact ? "单次播完停" : `播放 ${playCount} 次`));
      updateTimeUI();
    },
    play() {
      clearLoopTimer();
      if (segStart != null && (audio.currentTime < segStart || (segEnd != null && audio.currentTime >= segEnd - 0.1))) {
        audio.currentTime = segStart;
      }
      applyRate();
      return audio.play().catch(() => {});
    },
    pause() {
      clearLoopTimer();
      audio.pause();
      playBtn.textContent = "▶";
    },
    setRate(target) {
      const idx = SPEEDS.indexOf(Number(target));
      if (idx >= 0) {
        rateIdx = idx;
        applyRate();
      }
    },
    getPlayCount() {
      return playCount;
    }
  };
}
