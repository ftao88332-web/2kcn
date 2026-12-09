/**
 * 备份导出：用采集令牌即可拉全量成交，不需要 Cloudflare 管理凭证。
 * 只读、分页、按 (sold_at, source_pool, sale_id) 递增游标，导出可断点续跑。
 */
import { json, type Env } from "./auth";

const MAX_LIMIT = 500;

const COLS = `sale_id, source_pool, platform, card_id, player_id, player_name, overall, tier,
              collection, theme, sold_price, buyout_value, bid_count, avg_price, sold_at,
              badge_count, hof_count, legend_count, gold_count, foil, is_original,
              serial_number, max_number, badge_mapping_version, raw_hash, created_at`;

function encode(t: number, p: string, s: string): string {
  return `e${t}~${p}~${s}`;
}

function decode(c: string | null): { t: number; p: string; s: string } | null {
  if (!c || !c.startsWith("e")) return null;
  const parts = c.slice(1).split("~");
  if (parts.length !== 3) return null;
  const t = Number(parts[0]);
  if (!Number.isFinite(t)) return null;
  return { t, p: parts[1], s: parts[2] };
}

/** GET /internal/export?limit=500&cursor=e1700000000~pc~360287... */
export async function handleExport(url: URL, env: Env): Promise<Response> {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(url.searchParams.get("limit") || 500)));
  const cur = decode(url.searchParams.get("cursor"));

  const where = cur
    ? `WHERE sold_at > ?
        OR (sold_at = ? AND (source_pool > ? OR (source_pool = ? AND sale_id > ?)))`
    : "";
  const args = cur ? [cur.t, cur.t, cur.p, cur.p, cur.s] : [];

  // 多取一条用于判断是否还有下一页
  const rows = await env.DB.prepare(
    `SELECT ${COLS} FROM auction_sales ${where}
      ORDER BY sold_at ASC, source_pool ASC, sale_id ASC LIMIT ?`
  ).bind(...args, limit + 1).all();

  const list = (rows.results || []) as Record<string, unknown>[];
  const hasMore = list.length > limit;
  const items = hasMore ? list.slice(0, limit) : list;
  const last = items[items.length - 1];

  return json({
    ok: true,
    count: items.length,
    has_more: hasMore,
    next_cursor: last
      ? encode(Number(last.sold_at), String(last.source_pool), String(last.sale_id))
      : null,
    items,
  });
}
