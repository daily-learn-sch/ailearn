// iPhone 单手精听控制台组件（-3s / 播放暂停 / +3s / 单句循环 / 变速 / 进度拖动）
import { fmtClock, resolveAudioUrl } from "./config.js";

const SPEEDS = [0.75, 0.85, 1.0, 1.15];

export function createAudioDeck(container, { onPlayCount, onEnded, defaultRate = 1.0, compact = false } = {}) {
  const audio = document.createElement("audio");
  audio.preload = "metadata";
  audio.playsInline = true;
  audio.style.display = "none";

  let rateIdx = Math.max(0, SPEEDS.indexOf(defaultRate));
  let looping = false;
  let segStart = null;
  let segEnd = null;
  let playCount = 0;
  let hasCountedCurrentPlay = false;

  container.innerHTML = `
    <div class="player-deck">
      <div class="player-progress">
        <span class="tabular p-cur">00:00</span>
        <input class="player-range" type="range" min="0" max="1000" value="0" aria-label="音频进度">
        <span class="tabular p-dur">00:00</span>
      </div>
      <div class="player-controls">
        <button type="button" class="p-btn p-back" title="回退 3 秒">↺ 3s</button>
        <button type="button" class="p-btn p-loop" title="单句/单段循环">🔁</button>
        <button type="button" class="p-btn play p-play" title="播放或暂停">▶</button>
        <button type="button" class="p-btn p-speed" title="切换语速">${SPEEDS[rateIdx]}x</button>
        <button type="button" class="p-btn p-fwd" title="快进 3 秒">3s ↻</button>
      </div>
      ${compact ? "" : '<div class="p-meta" style="margin-top:8px;font-size:.76rem;color:rgba(255,255,255,.65);display:flex;justify-content:space-between"><span class="p-plays">播放 0 次</span><span class="p-hint">单手操作：回退 3s 复听连读最顺手</span></div>'}
    </div>`;
  container.appendChild(audio);

  const curEl = container.querySelector(".p-cur");
  const durEl = container.querySelector(".p-dur");
  const rangeEl = container.querySelector(".player-range");
  const playBtn = container.querySelector(".p-play");
  const loopBtn = container.querySelector(".p-loop");
  const speedBtn = container.querySelector(".p-speed");
  const backBtn = container.querySelector(".p-back");
  const fwdBtn = container.querySelector(".p-fwd");
  const playsEl = container.querySelector(".p-plays");

  let seeking = false;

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

  audio.addEventListener("loadedmetadata", updateTimeUI);
  audio.addEventListener("timeupdate", () => {
    if (segEnd != null && audio.currentTime >= segEnd - 0.05) {
      if (looping) {
        audio.currentTime = segStart ?? 0;
        audio.play().catch(() => {});
      } else {
        audio.pause();
        audio.currentTime = segStart ?? 0;
        playBtn.textContent = "▶";
        hasCountedCurrentPlay = false;
        if (onEnded) onEnded();
      }
    }
    updateTimeUI();
  });

  audio.addEventListener("play", () => {
    playBtn.textContent = "⏸";
    audio.playbackRate = SPEEDS[rateIdx];
    if (!hasCountedCurrentPlay) {
      hasCountedCurrentPlay = true;
      playCount++;
      if (playsEl) playsEl.textContent = `播放 ${playCount} 次`;
      if (onPlayCount) onPlayCount(playCount);
    }
  });

  audio.addEventListener("pause", () => {
    playBtn.textContent = "▶";
  });

  audio.addEventListener("ended", () => {
    hasCountedCurrentPlay = false;
    if (looping) {
      audio.currentTime = segStart ?? 0;
      audio.play().catch(() => {});
    } else {
      playBtn.textContent = "▶";
      if (onEnded) onEnded();
    }
  });

  playBtn.onclick = () => {
    if (audio.paused) {
      if (segStart != null && (audio.currentTime < segStart || (segEnd != null && audio.currentTime >= segEnd - 0.1))) {
        audio.currentTime = segStart;
      }
      audio.playbackRate = SPEEDS[rateIdx];
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  };

  backBtn.onclick = () => {
    const floor = segStart ?? 0;
    audio.currentTime = Math.max(floor, audio.currentTime - 3);
    updateTimeUI();
    if (audio.paused) audio.play().catch(() => {});
  };

  fwdBtn.onclick = () => {
    const ceil = segEnd ?? (Number.isFinite(audio.duration) ? audio.duration : audio.currentTime + 3);
    audio.currentTime = Math.min(ceil, audio.currentTime + 3);
    updateTimeUI();
  };

  loopBtn.onclick = () => {
    looping = !looping;
    loopBtn.classList.toggle("active", looping);
  };

  speedBtn.onclick = () => {
    rateIdx = (rateIdx + 1) % SPEEDS.length;
    audio.playbackRate = SPEEDS[rateIdx];
    speedBtn.textContent = `${SPEEDS[rateIdx]}x`;
  };

  rangeEl.addEventListener("input", () => {
    seeking = true;
    const start = segStart ?? 0;
    const dur = segEnd != null ? Math.max(0.1, segEnd - start) : (Number.isFinite(audio.duration) ? audio.duration : 0);
    if (dur > 0) {
      curEl.textContent = fmtClock((Number(rangeEl.value) / 1000) * dur);
    }
  });

  rangeEl.addEventListener("change", () => {
    const start = segStart ?? 0;
    const dur = segEnd != null ? Math.max(0.1, segEnd - start) : (Number.isFinite(audio.duration) ? audio.duration : 0);
    if (dur > 0) {
      audio.currentTime = start + (Number(rangeEl.value) / 1000) * dur;
    }
    seeking = false;
  });

  return {
    audio,
    setSource(url, { start = null, end = null, resetCount = true } = {}) {
      audio.pause();
      segStart = start;
      segEnd = end;
      const resolved = resolveAudioUrl(url);
      if (audio.src !== resolved && resolved) {
        audio.src = resolved;
        audio.load();
      }
      if (start != null) {
        try { audio.currentTime = start; } catch {}
      }
      if (resetCount) {
        playCount = 0;
        hasCountedCurrentPlay = false;
        if (playsEl) playsEl.textContent = "播放 0 次";
      }
      playBtn.textContent = "▶";
      updateTimeUI();
    },
    play() {
      if (segStart != null && (audio.currentTime < segStart || (segEnd != null && audio.currentTime >= segEnd - 0.1))) {
        audio.currentTime = segStart;
      }
      audio.playbackRate = SPEEDS[rateIdx];
      return audio.play().catch(() => {});
    },
    pause() {
      audio.pause();
    },
    setRate(target) {
      const idx = SPEEDS.indexOf(Number(target));
      if (idx >= 0) {
        rateIdx = idx;
        audio.playbackRate = SPEEDS[rateIdx];
        speedBtn.textContent = `${SPEEDS[rateIdx]}x`;
      }
    },
    getPlayCount() {
      return playCount;
    }
  };
}
