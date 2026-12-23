/**
 * 查询侧：全站成交历史 + 单卡历史。
 * 分页：时间排序走 keyset（cursor），价格排序走 offset；单页上限 100。
 */
import { json, type Env } from "./auth";

const MAX_PAGE = 100;

const SELECT_COLS = `sale_id, source_pool, platform, card_id, player_name, overall, tier,
                     collection, theme, sold_price, buyout_value, bid_count, avg_price,
                     sold_at, badge_count, hof_count, legend_count, gold_count,
                     foil, is_original, serial_number, max_number, badge_mapping_version`;

function num(v: string | null): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** window=24h|7d → 小时数。前端改用 window 后，同一 URL 才能在缓存里命中（date_from 精确到秒，永远不重复） */
function windowHours(v: string | null): number | null {
  if (v === "24h") return 24;
  if (v === "7d") return 168;
  return null;
}

function encodeCursor(soldAt: number, saleId: string): string {
  return `t${soldAt}_${saleId}`;
}

function decodeCursor(c: string | null): { soldAt: number; saleId: string } | null {
  if (!c || !c.startsWith("t")) return null;
  const i = c.indexOf("_");
  if (i < 0) return null;
  const soldAt = Number(c.slice(1, i));
  const saleId = c.slice(i + 1);
  if (!Number.isFinite(soldAt) || !saleId) return null;
  return { soldAt, saleId };
}

interface Filters {
  where: string[];
  args: unknown[];
}

function buildFilters(sp: URLSearchParams, opts: { allowCard?: boolean } = {}): Filters {
  const where: string[] = [];
  const args: unknown[] = [];

  if (!opts.allowCard) {
    const card = num(sp.get("card_id"));
    if (card != null) { where.push("card_id = ?"); args.push(card); }
  }

  const pool = sp.get("source_pool");
  if (pool && ["pc", "xbox", "consoles", "playstation"].includes(pool)) {
    where.push("source_pool = ?"); args.push(pool);
  }
  const platform = sp.get("platform");
  if (platform && ["pc", "consoles"].includes(platform)) {
    where.push("platform = ?"); args.push(platform);
  }

  if (sp.get("has_badges") === "1") where.push("badge_count > 0");
  if (sp.get("has_badges") === "0") where.push("badge_count = 0");

  const level = sp.get("badge_level");
  if (level === "hof") where.push("hof_count > 0");
  if (level === "legend") where.push("legend_count > 0");
  if (level === "gold") where.push("gold_count > 0");

  const minPrice = num(sp.get("min_price"));
  if (minPrice != null) { where.push("sold_price >= ?"); args.push(minPrice); }
  const maxPrice = num(sp.get("max_price"));
  if (maxPrice != null) { where.push("sold_price <= ?"); args.push(maxPrice); }

  const win = windowHours(sp.get("window"));
  const from = win != null ? Math.floor(Date.now() / 1000) - win * 3600 : num(sp.get("date_from"));
  if (from != null) { where.push("sold_at >= ?"); args.push(from); }
  const to = num(sp.get("date_to"));
  if (to != null) { where.push("sold_at <= ?"); args.push(to); }

  const ovr = num(sp.get("overall_min"));
  if (ovr != null) { where.push("overall >= ?"); args.push(ovr); }

  return { where, args };
}

/** GET /api/history */
export async function handleHistory(url: URL, env: Env): Promise<Response> {
  const sp = url.searchParams;
  const pageSize = Math.min(MAX_PAGE, Math.max(1, num(sp.get("page_size")) ?? 50));
  const sort = sp.get("sort") || "time_desc";
  const { where, args } = buildFilters(sp);

  const orderBy =
    sort === "price_desc" ? "sold_price DESC, sold_at DESC" :
    sort === "price_asc" ? "sold_price ASC, sold_at ASC" :
    sort === "time_asc" ? "sold_at ASC, sale_id ASC" :
    "sold_at DESC, sale_id DESC";

  const cursor = decodeCursor(sp.get("cursor"));
  if (cursor && (sort === "time_desc" || sort === "time_asc")) {
    const cmp = sort === "time_asc" ? ">" : "<";
    // 展开成 OR 形式，避免行值比较在某些 SQLite 构建上的兼容问题
    where.push(`(sold_at ${cmp} ? OR (sold_at = ? AND sale_id ${cmp} ?))`);
    args.push(cursor.soldAt, cursor.soldAt, cursor.saleId);
  }

  const offset = sort === "price_desc" || sort === "price_asc"
    ? Math.max(0, num(sp.get("offset")) ?? 0)
    : 0;

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sql = `SELECT ${SELECT_COLS} FROM auction_sales ${whereSql}
               ORDER BY ${orderBy} LIMIT ?${offset ? " OFFSET ?" : ""}`;
  const finalArgs = [...args, pageSize + 1];
  if (offset) finalArgs.push(offset);

  const rows = await env.DB.prepare(sql).bind(...finalArgs).all();
  const list = (rows.results || []) as Record<string, unknown>[];
  const hasMore = list.length > pageSize;
  const items = hasMore ? list.slice(0, pageSize) : list;

  const last = items[items.length - 1] as { sold_at?: number; sale_id?: string } | undefined;
  const timeSort = sort === "time_desc" || sort === "time_asc";
  // 价格排序用 offset 翻页，不返回 keyset 游标（否则前端会拿一个用不上的游标）
  const nextCursor = hasMore && last?.sale_id && timeSort
    ? encodeCursor(Number(last.sold_at), String(last.sale_id))
    : null;
  const nextOffset = hasMore && !timeSort ? offset + pageSize : null;

  return json({
    ok: true, count: items.length, has_more: hasMore,
    next_cursor: nextCursor, next_offset: nextOffset, items,
  });
}

/** GET /api/cards/:cardId/history */
export async function handleCardHistory(cardId: number, url: URL, env: Env): Promise<Response> {
  const sp = url.searchParams;
  const pageSize = Math.min(MAX_PAGE, Math.max(1, num(sp.get("page_size")) ?? 50));
  const { where, args } = buildFilters(sp, { allowCard: true });
  where.unshift("card_id = ?");
  args.unshift(cardId);

  const cursor = decodeCursor(sp.get("cursor"));
  if (cursor) {
    where.push("(sold_at < ? OR (sold_at = ? AND sale_id < ?))");
    args.push(cursor.soldAt, cursor.soldAt, cursor.saleId);
  }

  // INDEXED BY idx_sales_card_time：强制走 (card_id, sold_at)。
  // 不写 hint 时 SQLite 会选 (platform, sold_at)，在「该卡只有主机端」的场景下要沿全站主机成交
  // 往前扫几千行才凑够一页（实测 3077 行 vs 88 行）；语义完全不变，只是去掉这段白扫。
  const rows = await env.DB.prepare(
    `SELECT ${SELECT_COLS} FROM auction_sales INDEXED BY idx_sales_card_time WHERE ${where.join(" AND ")}
     ORDER BY sold_at DESC, sale_id DESC LIMIT ?`
  ).bind(...args, pageSize + 1).all();

  const list = (rows.results || []) as Record<string, unknown>[];
  const hasMore = list.length > pageSize;
  const items = hasMore ? list.slice(0, pageSize) : list;
  const last = items[items.length - 1] as { sold_at?: number; sale_id?: string } | undefined;

  return json({
    ok: true,
    card_id: cardId,
    count: items.length,
    has_more: hasMore,
    next_cursor: hasMore && last?.sale_id ? encodeCursor(Number(last.sold_at), String(last.sale_id)) : null,
    items,
  });
}

/** GET /api/badges/:badgeId/history?level=hof */
export async function handleBadgeHistory(badgeId: number, url: URL, env: Env): Promise<Response> {
  const sp = url.searchParams;
  const level = sp.get("level");
  const pageSize = Math.min(MAX_PAGE, Math.max(1, num(sp.get("page_size")) ?? 50));

  const where = ["b.badge_id = ?"];
  const args: unknown[] = [badgeId];
  if (level && ["hof", "legend", "gold", "unknown"].includes(level)) {
    where.push("b.badge_level = ?");
    args.push(level);
  }

  const rows = await env.DB.prepare(
    `SELECT s.sale_id, s.source_pool, s.platform, s.card_id, s.player_name, s.overall,
            s.sold_price, s.sold_at, s.badge_count, b.badge_level
       FROM auction_badges b JOIN auction_sales s
         ON s.source_pool = b.source_pool AND s.sale_id = b.sale_id
      WHERE ${where.join(" AND ")}
      ORDER BY s.sold_at DESC LIMIT ? OFFSET ?`
  ).bind(...args, pageSize, Math.max(0, num(sp.get("offset")) ?? 0)).all();

  return json({ ok: true, badge_id: badgeId, items: rows.results || [] });
}
