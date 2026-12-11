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
 *   GET  /api/cards/{cardId}/stats
 *   GET  /api/badges/{badgeId}/history?level=hof|legend|gold
 */
import { corsHeaders, guardIngest, json, type Env } from "./auth";
import { handleIngest, handleRunPut, handleStateGet, handleStatePut } from "./ingest";
import { handleBadgeHistory, handleCardHistory, handleHistory } from "./history";
import { handleCardStats, handleSummary } from "./stats";
import { handleExport } from "./export";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const cors = corsHeaders(env, req.headers.get("origin"));

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const respond = async (): Promise<Response> => {
      const path = url.pathname.replace(/\/$/, "") || "/";

      if (path === "/api/health") {
        const row = await env.DB.prepare(
          "SELECT COUNT(*) AS sales, MAX(created_at) AS last_sync, MAX(sold_at) AS last_sale FROM auction_sales"
        ).first();
        const r = row as { sales?: number; last_sync?: number; last_sale?: number } | null;
        return json({
          ok: true,
          sales: r?.sales ?? 0,
          last_sync: r?.last_sync ?? null,
          last_sale: r?.last_sale ?? null,
        });
      }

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

    try {
      const res = await respond();
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json({ ok: false, error: message }, 500, cors);
    }
  },
};
