/**
 * 2K Card Lab 成交历史 Worker
 *
 * 写入（Bearer INGEST_TOKEN）：
 *   POST /internal/ingest            批量写入成交 + 徽章，幂等
 *   GET  /internal/state             读采集游标
 *   POST /internal/state             写采集游标
 *
 * 查询（公开，分页上限 100）：
 *   GET  /api/health
 *   GET  /api/summary                市场页顶部指标
 *   GET  /api/history?card_id&platform&badge_level&min_price&max_price&date_from&date_to&sort&cursor&page_size
 *   GET  /api/cards/{cardId}/history
 *   GET  /api/cards/{cardId}/stats?platform=pc|consoles|both&window=24h|7d
 *   GET  /api/badges/{badgeId}/history?level=hof|legend|gold
 *
 * 性能与观测（本轮新增）：
 *   - 只读 GET 走边缘缓存（cache.ts），health / 单卡 stats / 单卡 history 各 60 秒；
 *   - 每个响应带 X-Cache、X-D1-Rows、Server-Timing(q=… rows≈… ms)，方便核对 D1 行读；
 *   - 错误响应（4xx/5xx）一律不写缓存，避免把瞬时故障固化。
 */
import { corsHeaders, guardIngest, json, type Env } from "./auth";
import { handleIngest, handleRunPut, handleStateGet, handleStatePut } from "./ingest";
import { handleBadgeHistory, handleCardHistory, handleHistory } from "./history";
import { handleCardStats, handleSummary } from "./stats";
import { handleExport } from "./export";
import { handleHealth, markHealthFromCache } from "./health";
import { meterDb, serverTiming } from "./metrics";
import { cacheEnabled, planFor, serveCached, type CacheState } from "./cache";
import { isQuotaError, quotaResponse } from "./db-errors";

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const started = performance.now();
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    const cors = corsHeaders(env, req.headers.get("origin"));

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    // 计量视图：只记录查询条数 / 行读 / 耗时，不改任何 SQL 语义
    const { db, m } = meterDb(env.DB);
    const senv: Env = { ...env, DB: db };

    const respond = async (): Promise<Response> => {
      if (path === "/api/health") return handleHealth(url, senv);

      // ---- 写入侧 ----
      if (path.startsWith("/internal/")) {
        const denied = guardIngest(req, senv);
        if (denied) return denied;

        if (path === "/internal/ingest" && req.method === "POST") return handleIngest(req, senv);
        if (path === "/internal/run" && req.method === "POST") return handleRunPut(req, senv);
        if (path === "/internal/state" && req.method === "GET") return handleStateGet(url, senv);
        if (path === "/internal/state" && req.method === "POST") return handleStatePut(req, senv);
        if (path === "/internal/export" && req.method === "GET") return handleExport(url, senv);
        return json({ ok: false, error: "not found" }, 404);
      }

      // ---- 查询侧 ----
      if (path === "/api/summary") return handleSummary(url, senv);
      if (path === "/api/history") return handleHistory(url, senv);

      const cardHistory = path.match(/^\/api\/cards\/(\d+)\/history$/);
      if (cardHistory) return handleCardHistory(Number(cardHistory[1]), url, senv);

      const cardStats = path.match(/^\/api\/cards\/(\d+)\/stats$/);
      if (cardStats) return handleCardStats(Number(cardStats[1]), url, senv);

      const badgeHistory = path.match(/^\/api\/badges\/(\d+)\/history$/);
      if (badgeHistory) return handleBadgeHistory(Number(badgeHistory[1]), url, senv);

      return json({ ok: false, error: "not found" }, 404);
    };

    const plan = req.method === "GET" ? planFor(path, url) : null;
    const caching = plan && cacheEnabled(env) ? plan : null;
    let state: CacheState = plan && !caching ? "OFF" : "BYPASS";

    let res: Response;
    try {
      if (caching) {
        const hit = await serveCached(ctx, caching, respond);
        res = hit.res;
        state = hit.state;
      } else {
        res = await respond();
      }
    } catch (err) {
      if (isQuotaError(err)) {
        // 额度耗尽：可等待恢复，给 503 + Retry-After，而不是笼统 5xx
        res = quotaResponse();
      } else {
        const message = err instanceof Error ? err.message : String(err);
        res = json({ ok: false, error: message }, 500);
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error(JSON.stringify({ event: "request_failed", path, error: message.slice(0, 300) }));
    }

    // 缓存命中的 health 只是「60 秒内的读数」，降级成 db: unknown，不冒充实时健康
    if (path === "/api/health" && state === "HIT") res = await markHealthFromCache(res);

    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    // 对外一律不进浏览器缓存：缓存只存在于边缘（见 cache.ts）。
    // 走缓存的分支已在 clientResponse 里设过 no-store，这里兜住直连分支
    // （/api/history、/api/summary、/api/badges/*、health?full=1 以及 4xx/5xx）。
    if (!res.headers.has("cache-control")) res.headers.set("Cache-Control", "no-store");

    const dur = performance.now() - started;
    res.headers.set("X-Cache", state);
    res.headers.set("X-D1-Rows", String(m.rows));
    res.headers.set("Server-Timing", serverTiming(m, state, dur));

    // 命中率 / 错误率的基础数据：一行 JSON，wrangler tail 或 Workers Logs 直接可聚合
    console.log(JSON.stringify({
      event: "req", path, method: req.method, status: res.status, cache: state,
      q: m.queries, rows: m.rows, db_ms: Math.round(m.ms), dur_ms: Math.round(dur),
    }));

    return res;
  },
};
