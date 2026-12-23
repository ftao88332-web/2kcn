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
 * 边缘缓存（cache.ts）：
 *   health / 单卡 stats / 单卡 history 各缓存 60 秒，CACHE_ENABLED=false 可整体关掉；
 *   4xx/5xx 不写缓存；对外一律 Cache-Control: no-store（只在边缘缓存，浏览器不缓存）。
 */
import { corsHeaders, guardIngest, json, type Env } from "./auth";
import { handleIngest, handleRunPut, handleStateGet, handleStatePut } from "./ingest";
import { handleBadgeHistory, handleCardHistory, handleHistory } from "./history";
import { handleCardStats, handleSummary } from "./stats";
import { handleExport } from "./export";
import { handleHealth } from "./health";
import { cacheEnabled, planFor, serveCached, type CacheState } from "./cache";

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const cors = corsHeaders(env, req.headers.get("origin"));

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const path = url.pathname.replace(/\/$/, "") || "/";

    const respond = async (): Promise<Response> => {
      // health 只读 collector_state（原来是全表 COUNT(*)，见 health.ts）
      if (path === "/api/health") return handleHealth(url, env);

      // ---- 写入侧 ----
      if (path.startsWith("/internal/")) {
        const denied = guardIngest(req, env);
        if (denied) return denied;

        if (path === "/internal/ingest" && req.method === "POST") return handleIngest(req, env);
        if (path === "/internal/run" && req.method === "POST") return handleRunPut(req, env);
        if (path === "/internal/state" && req.method === "GET") return handleStateGet(url, env);
        if (path === "/internal/state" && req.method === "POST") return handleStatePut(req, env);
        if (path === "/internal/export" && req.method === "GET") return handleExport(url, env);
        return json({ ok: false, error: "not found" }, 404);
      }

      // ---- 查询侧 ----
      if (path === "/api/summary") return handleSummary(url, env);
      if (path === "/api/history") return handleHistory(url, env);

      const cardHistory = path.match(/^\/api\/cards\/(\d+)\/history$/);
      if (cardHistory) return handleCardHistory(Number(cardHistory[1]), url, env);

      const cardStats = path.match(/^\/api\/cards\/(\d+)\/stats$/);
      if (cardStats) return handleCardStats(Number(cardStats[1]), url, env);

      const badgeHistory = path.match(/^\/api\/badges\/(\d+)\/history$/);
      if (badgeHistory) return handleBadgeHistory(Number(badgeHistory[1]), url, env);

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
      const message = err instanceof Error ? err.message : String(err);
      res = json({ ok: false, error: message }, 500);
    }

    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    if (path.startsWith("/internal/")) res.headers.set("Cache-Control", "no-store");
    res.headers.set("X-Cache", state);

    return res;
  },
};
