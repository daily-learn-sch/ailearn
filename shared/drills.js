// AI Learn v3.8 统一精听题库加载层（合并 Cloudflare R2 实时新题 + GitHub 历史归档 + 加餐题，彻底消除 GitHub PAT 单点断更）
import { getApiBase, resolveRoot } from "./config.js";

export async function loadDrillsCatalog({ extraDrills = [] } = {}) {
  const staticUrl = resolveRoot("listening/data/index.json");
  const apiBase = getApiBase();
  const liveUrl = apiBase ? `${apiBase}/api/drills` : "";

  const [staticRes, liveRes] = await Promise.allSettled([
    fetch(staticUrl, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : { drills: [] })),
    liveUrl
      ? fetch(liveUrl, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { drills: [] }))
      : Promise.resolve({ drills: [] })
  ]);

  const staticList =
    staticRes.status === "fulfilled" && Array.isArray(staticRes.value?.drills)
      ? staticRes.value.drills.map((d) => ({ ...d, source: d.source || "static" }))
      : [];
  const liveList =
    liveRes.status === "fulfilled" && Array.isArray(liveRes.value?.drills)
      ? liveRes.value.drills.map((d) => ({ ...d, source: "r2" }))
      : [];

  // 去重合并：同一日期优先采用 R2 实时版，再叠本地/云端加餐题
  const byDate = new Map();
  for (const d of staticList) {
    if (d && d.date) byDate.set(d.date, d);
  }
  for (const d of liveList) {
    if (d && d.date) byDate.set(d.date, d);
  }
  for (const d of extraDrills || []) {
    if (d && d.date && !byDate.has(d.date)) byDate.set(d.date, d);
  }

  return [...byDate.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export async function loadDrillDetail(item) {
  if (!item) throw new Error("missing drill item");
  if (item.is_extra && Array.isArray(item.sentences)) return item;

  const apiBase = getApiBase();
  const liveUrl = apiBase && item.date ? `${apiBase}/api/drills/${encodeURIComponent(item.date)}` : "";
  const staticPath = item.data
    ? resolveRoot(`listening/${String(item.data).replace(/^\/+/, "")}`)
    : resolveRoot(`listening/data/${item.date}.json`);

  // 优先走该条目声明的来源，失败自动互为兜底
  const order = item.source === "r2" ? [liveUrl, staticPath] : [staticPath, liveUrl];
  let lastErr = null;
  for (const url of order.filter(Boolean)) {
    try {
      const resp = await fetch(url, { cache: url === liveUrl ? "no-store" : "no-cache" });
      if (resp.ok) return await resp.json();
      lastErr = new Error(`HTTP ${resp.status} for ${url}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("failed to load drill detail");
}
