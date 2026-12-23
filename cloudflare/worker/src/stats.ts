/**
 * 统计侧：单卡成交统计、全站概览。
 * 口径提醒：徽章溢价只做同卡、同平台、同期三档对照，不跨卡直接相减。
 *
 * 性能改造（S2）：
 *   旧实现一次 stats 请求打 5 条 SQL（by_platform / badge bucket / hof>0 / hof=0 / total），
 *   5 条 WHERE 完全相同 → 同一批行被扫 5 遍；详情页还要为「另一个平台」再打一次 → 扫 10 遍。
 *   新实现只打 1 条 SQL（GROUP BY platform, bucket，把需要的度量一次算全），
 *   再在 Worker 内存里拼出原来那几种结构，字段与口径逐字段保持兼容。
 */
import { json, type Env } from "./auth";

/** 平台固定顺序：与 SQLite GROUP BY platform 的字典序一致（consoles < pc），保证数组顺序不变 */
const PLATFORM_ORDER = ["consoles", "pc"] as const;
type Platform = (typeof PLATFORM_ORDER)[number];

const BUCKETS = ["none", "few", "some", "many"] as const;

type Bucket = (typeof BUCKETS)[number];

type GroupRow = {
  platform: string;
  bucket: Bucket;
  sales: number;
  min_price: number | null;
  max_price: number | null;
  price_sum: number;
  with_badges: number;
  last_sold_at: number | null;
  hof_sales: number;
  hof_sum: number;
  plain_sales: number;
  plain_sum: number;
};

type Total = { sales: number; last_sold_at: number | null };
type PlatformRow = {
  platform: string;
  sales: number;
  min_price: number | null;
  max_price: number | null;
  avg_price: number | null;
  with_badges: number;
  last_sold_at: number | null;
};
type BucketRow = { bucket: string; sales: number; avg_price: number | null };
type TierRow = { sales: number; avg_price: number | null };

interface Block {
  total: Total;
  by_platform: PlatformRow[];
  by_badge_bucket: BucketRow[];
  hof_compare: {
    with_hof: TierRow;
    without_hof: TierRow;
    note: string;
  };
}

const HOF_NOTE = "仅同卡对照；跨卡比较需控制平台与成交时间";

/** window=24h|7d → 小时数；兼容旧的 from/to */
function windowHours(v: string | null): number | null {
  if (v === "24h") return 24;
  if (v === "7d") return 168;
  return null;
}

function resolveFrom(sp: URLSearchParams): number | null {
  const h = windowHours(sp.get("window"));
  if (h != null) return Math.floor(Date.now() / 1000) - h * 3600;
  const from = Number(sp.get("from") ?? "");
  return Number.isFinite(from) && from > 0 ? Math.floor(from) : null;
}

function intOf(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** CAST(AVG(x) AS INTEGER)：SQLite 是向零截断，这里用 Math.trunc 对齐 */
function avgOf(sum: number, count: number): number | null {
  if (!count) return null;
  return Math.trunc(sum / count);
}

function buildBlock(rows: GroupRow[], platforms: Platform[]): Block {
  const mine = rows.filter((r) => (platforms as string[]).includes(r.platform));

  let sales = 0;
  let priceSum = 0;
  let withBadges = 0;
  let lastSoldAt: number | null = null;
  let hofSales = 0;
  let hofSum = 0;
  let plainSales = 0;
  let plainSum = 0;

  for (const r of mine) {
    sales += intOf(r.sales);
    priceSum += intOf(r.price_sum);
    withBadges += intOf(r.with_badges);
    if (r.last_sold_at != null && (lastSoldAt == null || r.last_sold_at > lastSoldAt)) {
      lastSoldAt = r.last_sold_at;
    }
    hofSales += intOf(r.hof_sales);
    hofSum += intOf(r.hof_sum);
    plainSales += intOf(r.plain_sales);
    plainSum += intOf(r.plain_sum);
  }

  // by_platform：按平台顺序各一行（旧实现 GROUP BY platform 也是这个顺序）
  const byPlatform: PlatformRow[] = [];
  for (const p of PLATFORM_ORDER) {
    if (!platforms.includes(p)) continue;
    const g = mine.filter((r) => r.platform === p);
    if (!g.length) continue;
    let s = 0;
    let sum = 0;
    let wb = 0;
    let last: number | null = null;
    let min: number | null = null;
    let max: number | null = null;
    for (const r of g) {
      s += intOf(r.sales);
      sum += intOf(r.price_sum);
      wb += intOf(r.with_badges);
      if (r.last_sold_at != null && (last == null || r.last_sold_at > last)) last = r.last_sold_at;
      if (r.min_price != null && (min == null || r.min_price < min)) min = r.min_price;
      if (r.max_price != null && (max == null || r.max_price > max)) max = r.max_price;
    }
    if (!s) continue;
    byPlatform.push({
      platform: p,
      sales: s,
      min_price: min,
      max_price: max,
      avg_price: avgOf(sum, s),
      with_badges: wb,
      last_sold_at: last,
    });
  }

  // by_badge_bucket：旧实现 GROUP BY 表达式，SQLite 出来是按 bucket 名字典序（few < many < none < some）
  const byBucket: BucketRow[] = [];
  for (const b of [...BUCKETS].sort()) {
    const g = mine.filter((r) => r.bucket === b);
    if (!g.length) continue;
    let s = 0;
    let sum = 0;
    for (const r of g) {
      s += intOf(r.sales);
      sum += intOf(r.price_sum);
    }
    if (!s) continue;
    byBucket.push({ bucket: b, sales: s, avg_price: avgOf(sum, s) });
  }

  return {
    total: { sales, last_sold_at: lastSoldAt },
    by_platform: byPlatform,
    by_badge_bucket: byBucket,
    hof_compare: {
      // 旧的聚合查询即使 0 行也会返回一行 {sales:0, avg_price:null}，这里保持一致
      with_hof: { sales: hofSales, avg_price: avgOf(hofSum, hofSales) },
      without_hof: { sales: plainSales, avg_price: avgOf(plainSum, plainSales) },
      note: HOF_NOTE,
    },
  };
}

/**
 * GET /api/cards/:cardId/stats
 *   ?platform=pc|consoles          旧用法：单平台（字段逐字段不变）
 *   ?platform=both                 新用法：一次返回 pc / consoles 两份，省掉一次往返
 *   ?window=24h|7d  或  ?from=&to= 时间范围（window 为新增，from/to 兼容保留）
 */
export async function handleCardStats(cardId: number, url: URL, env: Env): Promise<Response> {
  const sp = url.searchParams;
  const platformParam = sp.get("platform");
  const wantBoth = platformParam === "both";

  const where: string[] = ["card_id = ?"];
  const args: (string | number)[] = [cardId];
  if (!wantBoth && platformParam && (PLATFORM_ORDER as readonly string[]).includes(platformParam)) {
    where.push("platform = ?");
    args.push(platformParam);
  }
  const from = resolveFrom(sp);
  if (from != null) {
    where.push("sold_at >= ?");
    args.push(from);
  }
  const toRaw = Number(sp.get("to") ?? "");
  const to = Number.isFinite(toRaw) && toRaw > 0 ? Math.floor(toRaw) : null;
  if (to != null) {
    where.push("sold_at <= ?");
    args.push(to);
  }

  const rows = await env.DB.prepare(
    `SELECT platform,
            CASE
              WHEN badge_count = 0 THEN 'none'
              WHEN badge_count <= 2 THEN 'few'
              WHEN badge_count <= 5 THEN 'some'
              ELSE 'many'
            END AS bucket,
            COUNT(*)                          AS sales,
            MIN(sold_price)                   AS min_price,
            MAX(sold_price)                   AS max_price,
            SUM(sold_price)                   AS price_sum,
            SUM(CASE WHEN badge_count > 0 THEN 1 ELSE 0 END) AS with_badges,
            MAX(sold_at)                      AS last_sold_at,
            SUM(CASE WHEN hof_count > 0 THEN 1 ELSE 0 END)   AS hof_sales,
            SUM(CASE WHEN hof_count > 0 THEN sold_price ELSE 0 END) AS hof_sum,
            SUM(CASE WHEN hof_count = 0 THEN 1 ELSE 0 END)   AS plain_sales,
            SUM(CASE WHEN hof_count = 0 THEN sold_price ELSE 0 END) AS plain_sum
       FROM auction_sales
      WHERE ${where.join(" AND ")}
      GROUP BY platform, bucket`
  ).bind(...args).all<GroupRow>();

  const groupRows = (rows.results || []) as GroupRow[];

  if (wantBoth) {
    return json({
      ok: true,
      card_id: cardId,
      platform: "both",
      window: sp.get("window") || null,
      from,
      both: {
        consoles: buildBlock(groupRows, ["consoles"]),
        pc: buildBlock(groupRows, ["pc"]),
      },
    });
  }

  // 旧用法：platform 非法/缺省时等价于「不分平台」
  const platforms: Platform[] = platformParam && (PLATFORM_ORDER as readonly string[]).includes(platformParam)
    ? [platformParam as Platform]
    : [...PLATFORM_ORDER];

  return json({
    ok: true,
    card_id: cardId,
    platform: platformParam || null,
    from,
    ...buildBlock(groupRows, platforms),
  });
}

/** GET /api/summary —— 全站概览（冷接口，暂无前端调用方，保持原样） */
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
