/**
 * GET /api/health —— 轻量健康检查 / 同步时间。
 *
 * 旧实现在 auction_sales 上跑 COUNT(*) + MAX(created_at) + MAX(sold_at)：
 * 每次调用都要扫全表（10 万行级别），是详情页 4 个请求里 99% 行读取的来源。
 *
 * 新实现只读 collector_state：
 *   - 采集器每轮结束都会 POST /internal/state，仅当 status='ok' 才推进 last_success_at；
 *   - 只取 collector_name='history-incremental'，backfill / window 的历史回填不会污染实时同步时间；
 *   - 按池（pc/xbox → pc，consoles/playstation → consoles）分别取最近成功时间，
 *     两个平台各自独立判断，避免「一个平台停了但整体看起来正常」。
 *
 * 口径提醒：last_sync 是「成交库最近一次成功同步时间」，不是「某张卡最近成交时间」。
 * 后者的正确来源是 /api/cards/{id}/stats 的 total.last_sold_at。
 */
import { POOL_PLATFORM, json, type Env } from "./auth";
import { isQuotaError, quotaResponse } from "./db-errors";

/** 采集器常量，与 scraper/history_collect.py:35 保持一致 */
const INCREMENTAL_COLLECTOR = "history-incremental";

type StateRow = {
  platform: string;
  last_success_at: number | null;
  last_status: string | null;
  updated_at: number | null;
};

type PlatformKey = "pc" | "consoles";

/** 老的 sales / last_sale 字段没有任何前端调用方，默认不再查；需要时用 ?full=1 显式要 */
function wantsFull(url: URL): boolean {
  return url.searchParams.get("full") === "1";
}

export async function handleHealth(url: URL, env: Env): Promise<Response> {
  // db 字段语义：ok = 本次真的查到了；unknown = 结果来自缓存，没真查；error = 本次查失败。
  // 之前无论 D1 是否可用都回 ok: true，缓存命中时更是「假健康」，把额度耗尽瞒了过去。
  let rows: D1Result<StateRow>;
  try {
    rows = await env.DB.prepare(
      `SELECT platform, MAX(last_success_at) AS last_success_at,
              MAX(last_status) AS last_status, MAX(updated_at) AS updated_at
         FROM collector_state
        WHERE collector_name = ?
        GROUP BY platform`
    ).bind(INCREMENTAL_COLLECTOR).all<StateRow>();
  } catch (err) {
    if (isQuotaError(err)) return quotaResponse();
    console.error(JSON.stringify({ event: "health_db_failed", error: String(err).slice(0, 300) }));
    return json(
      {
        ok: false,
        db: "error",
        error: "db_unavailable",
        message: "成交库暂时不可用，健康状态无法确认，请稍后重试。",
      },
      503,
    );
  }

  const sources = (rows.results || []).map((r) => ({
    pool: r.platform,
    platform: POOL_PLATFORM[r.platform as keyof typeof POOL_PLATFORM] ?? null,
    last_success_at: r.last_success_at ?? null,
    last_status: r.last_status ?? null,
    updated_at: r.updated_at ?? null,
  }));

  const byPlatform: Record<PlatformKey, number | null> = { pc: null, consoles: null };
  for (const s of sources) {
    if (!s.platform || s.last_success_at == null) continue;
    const cur = byPlatform[s.platform];
    if (cur == null || s.last_success_at > cur) byPlatform[s.platform] = s.last_success_at;
  }

  const candidates = [byPlatform.pc, byPlatform.consoles].filter((v): v is number => v != null);
  const lastSync = candidates.length ? Math.max(...candidates) : null;

  let sales: number | null = null;
  let lastSale: number | null = null;
  if (wantsFull(url)) {
    try {
      const row = await env.DB.prepare(
        "SELECT COUNT(*) AS sales, MAX(sold_at) AS last_sale FROM auction_sales"
      ).first<{ sales: number; last_sale: number | null }>();
      sales = row?.sales ?? 0;
      lastSale = row?.last_sale ?? null;
    } catch (err) {
      if (isQuotaError(err)) return quotaResponse();
      return json(
        {
          ok: false,
          db: "error",
          error: "db_unavailable",
          message: "成交库暂时不可用（全量统计需要整表扫描），请稍后重试。",
        },
        503,
      );
    }
  }

  return json({
    ok: true,
    // ok = 本次真的查到了 D1；缓存命中的副本会被 index.ts 改写成 unknown
    db: "ok",
    // 兼容字段：调用方若还读着这两个键，默认是 null；需要数值时加 ?full=1
    sales,
    last_sync: lastSync,
    last_sale: lastSale,
    last_sync_by_platform: byPlatform,
    sync_sources: sources,
  });
}

/**
 * 缓存命中时的健康副本：还没过期的那份读数只能说明「60 秒内查过一次」，
 * 不能说明现在 D1 可用。把 db 降级成 unknown 并标注读数时间，避免用缓存冒充实时健康。
 */
export async function markHealthFromCache(res: Response): Promise<Response> {
  try {
    const body = (await res.clone().json()) as Record<string, unknown>;
    body.db = "unknown";
    body.db_source = "cache";
    const cachedAt = res.headers.get("x-cached-at");
    body.db_checked_at = cachedAt ? Number(cachedAt) : null;

    const headers = new Headers(res.headers);
    headers.delete("content-length");
    headers.set("content-type", "application/json; charset=utf-8");
    return new Response(JSON.stringify(body), { status: res.status, headers });
  } catch {
    return res;
  }
}
