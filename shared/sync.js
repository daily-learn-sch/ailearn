// AI Learn v3.7 Mac <-> iPhone 跨设备云端同步引擎（今日弹性排课、已完成块、专注统计、加餐精听与雅思记录）
import { shanghaiToday } from "./config.js";
import { isSignedIn } from "./auth.js";
import { sbGet, sbUpsert, isMissingTableError } from "./supabase.js";

const SYNC_TABLE = "daily_study_state";
const IELTS_TABLE = "ielts_attempts";
let syncTableMissing = false;
let ieltsTableMissing = false;
let pendingPatch = null;
let flushTimer = null;

function mergeFocusStats(localStats, cloudStats) {
  const a = localStats && typeof localStats === "object" ? localStats : {};
  const b = cloudStats && typeof cloudStats === "object" ? cloudStats : {};
  const ids = Array.from(new Set([...(a.completedIds || []), ...(b.completedIds || [])]));
  const focusedSec = Math.max(Number(a.focusedSec || 0), Number(b.focusedSec || 0));
  const awaySec = Math.max(Number(a.awaySec || 0), Number(b.awaySec || 0));
  const distractions = Math.max(Number(a.distractions || 0), Number(b.distractions || 0));
  const completedBlocks = Math.max(Number(a.completedBlocks || 0), Number(b.completedBlocks || 0), ids.length);
  return { focusedSec, awaySec, distractions, completedBlocks, completedIds: ids };
}

function mergeExtraDrills(localArr, cloudArr) {
  const map = new Map();
  for (const item of [...(cloudArr || []), ...(localArr || [])]) {
    if (item && item.date) map.set(item.date, item);
  }
  return [...map.values()].sort((x, y) => String(y.date).localeCompare(String(x.date))).slice(0, 12);
}

export async function fetchCloudStudyState(date = shanghaiToday()) {
  if (!isSignedIn() || syncTableMissing) return null;
  try {
    const rows = await sbGet(SYNC_TABLE, `study_date=eq.${encodeURIComponent(date)}&limit=1`);
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (err) {
    if (isMissingTableError(err)) syncTableMissing = true;
    return null;
  }
}

export async function pushCloudStudyState(patch = {}, date = shanghaiToday()) {
  if (!isSignedIn() || syncTableMissing) return false;
  pendingPatch = {
    date,
    data: { ...(pendingPatch && pendingPatch.date === date ? pendingPatch.data : {}), ...patch }
  };
  clearTimeout(flushTimer);
  flushTimer = setTimeout(async () => {
    const job = pendingPatch;
    pendingPatch = null;
    if (!job || !isSignedIn() || syncTableMissing) return;
    try {
      const existing = await fetchCloudStudyState(job.date);
      const base = existing || {
        study_date: job.date,
        preferred_minutes: 15,
        day_plan: {},
        completed_block_ids: [],
        focus_stats: {},
        extra_drills: []
      };
      const next = {
        study_date: job.date,
        preferred_minutes: job.data.preferred_minutes != null ? Number(job.data.preferred_minutes) : Number(base.preferred_minutes || 15),
        day_plan: job.data.day_plan != null ? job.data.day_plan : (base.day_plan || {}),
        completed_block_ids: Array.from(new Set([...(base.completed_block_ids || []), ...(job.data.completed_block_ids || [])])),
        focus_stats: job.data.focus_stats ? mergeFocusStats(job.data.focus_stats, base.focus_stats) : (base.focus_stats || {}),
        extra_drills: job.data.extra_drills ? mergeExtraDrills(job.data.extra_drills, base.extra_drills) : (base.extra_drills || []),
        updated_at: new Date().toISOString()
      };
      // 如果明确传入替换后的 completed_block_ids（如取消勾选），以传入为准
      if (Array.isArray(job.data.replace_completed_block_ids)) {
        next.completed_block_ids = job.data.replace_completed_block_ids;
        next.focus_stats = { ...(next.focus_stats || {}), completedIds: job.data.replace_completed_block_ids };
      }
      await sbUpsert(SYNC_TABLE, next, "study_date");
    } catch (err) {
      if (isMissingTableError(err)) syncTableMissing = true;
    }
  }, 550);
  return true;
}

export async function loadIeltsAttempts(limit = 40) {
  if (ieltsTableMissing) return [];
  try {
    const rows = await sbGet(IELTS_TABLE, `select=id,attempt_date,module,task_type,topic,band_est,scores_detail,duration_sec,model_used,created_at&order=created_at.desc&limit=${limit}`);
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (isMissingTableError(err)) ieltsTableMissing = true;
    return [];
  }
}

export async function saveIeltsAttempt(row) {
  if (!isSignedIn() || ieltsTableMissing) return { saved: false };
  try {
    await sbUpsert(IELTS_TABLE, {
      attempt_date: shanghaiToday(),
      ...row
    });
    return { saved: true };
  } catch (err) {
    if (isMissingTableError(err)) ieltsTableMissing = true;
    return { saved: false, error: err?.message };
  }
}

export { mergeFocusStats, mergeExtraDrills };
