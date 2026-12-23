/** 成交历史 API 客户端（Cloudflare Worker + D1）
 *
 * 只读接口，公开可访问；写入接口需要令牌，前端永不触碰。
 * 所有请求失败都返回 { ok:false }，调用方直接展示"暂时不可用"，不制造假数据。
 */

export const HISTORY_API = (
  process.env.NEXT_PUBLIC_HISTORY_API || "https://api.2kcardlab.top"
).replace(/\/$/, "");

export type SaleRow = {
  sale_id: string;
  source_pool: string;
  platform: "pc" | "consoles";
  card_id: number;
  player_name: string | null;
  overall: number | null;
  tier: number | null;
  collection: string | null;
  theme: string | null;
  sold_price: number;
  buyout_value: number;
  bid_count: number;
  avg_price: number | null;
  sold_at: number;
  badge_count: number;
  hof_count: number;
  legend_count: number;
  gold_count: number;
  foil: number;
  is_original: number;
  serial_number: number | null;
  max_number: number | null;
  badge_mapping_version: string;
};

export type HistoryPage = {
  items: SaleRow[];
  count: number;
  has_more: boolean;
  next_cursor: string | null;
  next_offset: number | null;
};

export type Summary = {
  total: {
    sales: number;
    min_price: number | null;
    avg_price: number | null;
    last_sold_at: number | null;
    cards: number;
    with_badges: number | null;
  };
  last_24h: { sales: number; avg_price: number | null };
};

/** 单卡统计的一份「端内」数据：旧接口整体返回它，新接口 platform=both 时每端各一份 */
export type CardStatsBlock = {
  total: { sales: number; last_sold_at: number | null };
  by_platform: {
    platform: string;
    sales: number;
    min_price: number | null;
    max_price: number | null;
    avg_price: number | null;
    with_badges: number;
    last_sold_at: number | null;
  }[];
  by_badge_bucket: { bucket: string; sales: number; avg_price: number | null }[];
  hof_compare: {
    with_hof: { sales: number; avg_price: number | null } | null;
    without_hof: { sales: number; avg_price: number | null } | null;
    note: string;
  };
};

export type CardStats = CardStatsBlock & { card_id: number };

/** platform=both：一次请求拿到两端的完整统计（Worker 单次扫描产出） */
export type CardStatsBoth = {
  card_id: number;
  platform: "both";
  window: "24h" | "7d" | null;
  from: number | null;
  both: { consoles: CardStatsBlock; pc: CardStatsBlock };
};

export type HistoryQuery = {
  card_id?: number | string;
  platform?: "pc" | "consoles" | "";
  badge_level?: "hof" | "legend" | "gold" | "";
  has_badges?: "0" | "1" | "";
  min_price?: number | null;
  max_price?: number | null;
  /** 相对时间窗：优先于 date_from 使用，URL 稳定才能吃到边缘缓存 */
  window?: "24h" | "7d";
  date_from?: number | null;
  date_to?: number | null;
  overall_min?: number | null;
  sort?: "time_desc" | "time_asc" | "price_desc" | "price_asc";
  cursor?: string | null;
  offset?: number;
  page_size?: number;
};

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function getJson<T>(path: string, timeout = 15000, signal?: AbortSignal): Promise<Result<T>> {
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
  const onOuterAbort = () => ctl?.abort();
  if (signal) {
    if (signal.aborted) ctl?.abort();
    else signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  try {
    const res = await fetch(HISTORY_API + path, {
      headers: { accept: "application/json" },
      signal: ctl ? ctl.signal : undefined,
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const body = (await res.json()) as T & { ok?: boolean; error?: string };
    if (body && body.ok === false) return { ok: false, error: body.error || "请求失败" };
    return { ok: true, data: body };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "网络错误" };
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

/** window → 秒级 date_from（仅用于兼容还没升级的 Worker） */
export function windowFrom(window: "24h" | "7d"): number {
  return Math.floor(Date.now() / 1000) - (window === "7d" ? 168 : 24) * 3600;
}

function qs(q: HistoryQuery): string {
  const sp = new URLSearchParams();
  const set = (k: string, v: unknown) => {
    if (v === null || v === undefined || v === "") return;
    sp.set(k, String(v));
  };
  set("card_id", q.card_id);
  set("platform", q.platform);
  set("badge_level", q.badge_level);
  set("has_badges", q.has_badges);
  set("min_price", q.min_price);
  set("max_price", q.max_price);
  if (q.window) {
    // window 是新写法；同时补一个 date_from，是为了「站点已更新、Worker 还没部署」的窗口期
    // 老 Worker 也仍按正确时间范围过滤。Worker 侧带 window 时不会再读 date_from，
    // 缓存键也只认 window，所以不会把缓存打碎。
    set("window", q.window);
    set("date_from", q.date_from ?? windowFrom(q.window));
  } else {
    set("date_from", q.date_from);
    set("date_to", q.date_to);
  }
  set("overall_min", q.overall_min);
  set("sort", q.sort);
  set("cursor", q.cursor);
  if (q.offset) set("offset", q.offset);
  set("page_size", q.page_size);
  return sp.toString();
}

export function fetchHistory(q: HistoryQuery): Promise<Result<HistoryPage>> {
  return getJson<HistoryPage>(`/api/history?${qs(q)}`);
}

export function fetchCardHistory(
  cardId: number | string,
  q: HistoryQuery = {},
  signal?: AbortSignal
): Promise<Result<HistoryPage>> {
  return getJson<HistoryPage>(`/api/cards/${cardId}/history?${qs(q)}`, 15000, signal);
}

export function fetchCardStats(
  cardId: number | string,
  q: { platform?: "pc" | "consoles" | ""; window?: "24h" | "7d"; date_from?: number | null } = {},
  signal?: AbortSignal
): Promise<Result<CardStats>> {
  const sp = new URLSearchParams();
  if (q.platform) sp.set("platform", q.platform);
  if (q.window) sp.set("window", q.window);
  else if (q.date_from) sp.set("from", String(q.date_from));
  const tail = sp.toString();
  return getJson<CardStats>(`/api/cards/${cardId}/stats${tail ? `?${tail}` : ""}`, 15000, signal);
}

/**
 * 一次取两端的统计。
 * 老 Worker 不认识 platform=both（会把它当成「不分端」返回合并值），
 * 所以调用方必须检查 `both` 是否存在，不存在就退回两次 fetchCardStats。
 */
export function fetchCardStatsBoth(
  cardId: number | string,
  q: { window?: "24h" | "7d" } = {},
  signal?: AbortSignal
): Promise<Result<CardStatsBoth>> {
  const sp = new URLSearchParams({ platform: "both" });
  if (q.window) {
    sp.set("window", q.window);
    // 同 qs()：补 from 让还没升级的 Worker 也能按同一时间范围过滤
    sp.set("from", String(windowFrom(q.window)));
  }
  return getJson<CardStatsBoth>(`/api/cards/${cardId}/stats?${sp.toString()}`, 15000, signal);
}

export function fetchSummary(platform?: "pc" | "consoles"): Promise<Result<Summary>> {
  return getJson<Summary>(`/api/summary${platform ? `?platform=${platform}` : ""}`);
}

export type Health = {
  /** 全库成交条数：默认不在轻量 health 里算（要扫全表），需要时加 ?full=1 */
  sales: number | null;
  /** 最近一次成功增量同步时间（collector_state.last_success_at 的跨平台最大值），秒 */
  last_sync: number | null;
  /** 成交库最新一笔成交时间（MAX(sold_at)）；同样只在 ?full=1 时返回 */
  last_sale: number | null;
  /** 两端各自最近一次成功同步时间，用于区分「单端停摆」 */
  last_sync_by_platform?: { pc: number | null; consoles: number | null };
  sync_sources?: {
    pool: string;
    platform: "pc" | "consoles" | null;
    last_success_at: number | null;
    last_status: string | null;
    updated_at: number | null;
  }[];
};

/** 成交库自检：前端用它展示「数据同步到什么时候」，不再借用 prices.json 的时间戳 */
export function fetchHealth(signal?: AbortSignal): Promise<Result<Health>> {
  return getJson<Health>("/api/health", 8000, signal);
}

/** 秒级时间戳 → 本地时间字符串 */
export function soldAt(ts: number | null | undefined): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function soldAgo(ts: number | null | undefined): string {
  if (!ts) return "—";
  const diff = Math.max(0, Date.now() - ts * 1000);
  const m = Math.round(diff / 60000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m} 分钟前`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} 小时前` : `${Math.round(h / 24)} 天前`;
}

/** 徽章档位标签：hof/legend/gold 计数，全 0 就是"未加徽章" */
export function badgeLabel(r: Pick<SaleRow, "badge_count" | "hof_count" | "legend_count" | "gold_count">): string {
  if (!r.badge_count) return "—";
  const parts: string[] = [];
  if (r.hof_count) parts.push(`${r.hof_count} HOF`);
  if (r.legend_count) parts.push(`${r.legend_count} LGD`);
  if (r.gold_count) parts.push(`${r.gold_count} GLD`);
  return parts.length ? parts.join(" · ") : `${r.badge_count} 枚`;
}

export type BadgeTier = { key: "hof" | "legend" | "gold" | "unknown"; label: string; count: number; cls: string };

/** 徽章档位明细：源接口只回数字 id，不告诉具体是哪一枚徽章、也不回名称 */
export function badgeTiers(
  r: Pick<SaleRow, "badge_count" | "hof_count" | "legend_count" | "gold_count">,
): BadgeTier[] {
  const known = (r.hof_count ?? 0) + (r.legend_count ?? 0) + (r.gold_count ?? 0);
  const unknown = Math.max(0, (r.badge_count ?? 0) - known);
  const out: BadgeTier[] = [];
  if (r.hof_count) out.push({ key: "hof", label: "名人堂", count: r.hof_count, cls: "text-violet-300" });
  if (r.legend_count) out.push({ key: "legend", label: "传奇", count: r.legend_count, cls: "text-amber-300" });
  if (r.gold_count) out.push({ key: "gold", label: "黄金", count: r.gold_count, cls: "text-yellow-300" });
  if (unknown) out.push({ key: "unknown", label: "未识别档", count: unknown, cls: "text-slate-500" });
  return out;
}
