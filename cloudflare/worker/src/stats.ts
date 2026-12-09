/**
 * 统计侧：单卡成交统计、全站概览。
 * 口径提醒：徽章溢价只做同卡、同平台、同期三档对照，不跨卡直接相减。
 */
import { json, type Env } from "./auth";

/** GET /api/cards/:cardId/stats */
export async function handleCardStats(cardId: number, env: Env): Promise<Response> {
  const byPlatform = await env.DB.prepare(
    `SELECT platform,
            COUNT(*)                    AS sales,
            MIN(sold_price)             AS min_price,
            MAX(sold_price)             AS max_price,
            CAST(AVG(sold_price) AS INTEGER) AS avg_price,
            SUM(CASE WHEN badge_count > 0 THEN 1 ELSE 0 END) AS with_badges,
            MAX(sold_at)                AS last_sold_at
       FROM auction_sales WHERE card_id = ?
      GROUP BY platform`
  ).bind(cardId).all();

  const byBadge = await env.DB.prepare(
    `SELECT CASE
              WHEN badge_count = 0 THEN 'none'
              WHEN badge_count <= 2 THEN 'few'
              WHEN badge_count <= 5 THEN 'some'
              ELSE 'many'
            END AS bucket,
            COUNT(*)                        AS sales,
            CAST(AVG(sold_price) AS INTEGER) AS avg_price
       FROM auction_sales WHERE card_id = ?
      GROUP BY bucket`
  ).bind(cardId).all();

  const byTier = await env.DB.prepare(
    `SELECT COUNT(*)                        AS sales,
            CAST(AVG(sold_price) AS INTEGER) AS avg_price
       FROM auction_sales WHERE card_id = ? AND hof_count > 0`
  ).bind(cardId).all();
  const noTier = await env.DB.prepare(
    `SELECT COUNT(*)                        AS sales,
            CAST(AVG(sold_price) AS INTEGER) AS avg_price
       FROM auction_sales WHERE card_id = ? AND hof_count = 0`
  ).bind(cardId).first();

  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS sales, MAX(sold_at) AS last_sold_at
       FROM auction_sales WHERE card_id = ?`
  ).bind(cardId).first();

  return json({
    ok: true,
    card_id: cardId,
    total,
    by_platform: byPlatform.results || [],
    by_badge_bucket: byBadge.results || [],
    hof_compare: {
      with_hof: (byTier.results || [])[0] ?? null,
      without_hof: noTier ?? null,
      note: "仅同卡对照；跨卡比较需控制平台与成交时间",
    },
  });
}

/** GET /api/summary —— 市场页顶部四个指标 */
export async function handleSummary(url: URL, env: Env): Promise<Response> {
  const platform = url.searchParams.get("platform");
  const where = platform && ["pc", "consoles"].includes(platform) ? "WHERE platform = ?" : "";
  const args = where ? [platform] : [];

  const all = await env.DB.prepare(
    `SELECT COUNT(*) AS sales,
            MIN(sold_price) AS min_price,
            CAST(AVG(sold_price) AS INTEGER) AS avg_price,
            MAX(sold_at) AS last_sold_at,
            COUNT(DISTINCT card_id) AS cards,
            SUM(CASE WHEN badge_count > 0 THEN 1 ELSE 0 END) AS with_badges
       FROM auction_sales ${where}`
  ).bind(...args).first();

  const dayStart = Math.floor(Date.now() / 1000) - 86400;
  const today = await env.DB.prepare(
    `SELECT COUNT(*) AS sales, CAST(AVG(sold_price) AS INTEGER) AS avg_price
       FROM auction_sales ${where ? where + " AND " : "WHERE "} sold_at >= ?`
  ).bind(...args, dayStart).first();

  return json({ ok: true, total: all, last_24h: today });
}
