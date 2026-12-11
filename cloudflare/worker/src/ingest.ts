/**
 * 写入侧：成交批次、采集状态、运行记录。
 * 幂等：主键唯一 + INSERT OR IGNORE，重复提交不会产生新行，也不会改动已有行。
 */
import {
  BADGE_MAPPING_VERSION, POOL_PLATFORM, SOURCE_POOLS, SourcePool,
  platformOfSaleId, json, type Env,
} from "./auth";

type BadgeLevel = "hof" | "legend" | "gold" | "unknown";

interface SaleIn {
  sale_id: string;
  source_pool: string;
  card_id: number;
  player_id?: number | null;
  player_name?: string | null;
  overall?: number | null;
  tier?: number | null;
  collection?: string | null;
  theme?: string | null;
  sold_price: number;
  buyout_value?: number;
  bid_count?: number;
  avg_price?: number | null;
  sold_at: number;
  badges?: { id: number; level: BadgeLevel }[];
  badge_count?: number;
  hof_count?: number;
  legend_count?: number;
  gold_count?: number;
  foil?: number;
  is_original?: number;
  serial_number?: number | null;
  max_number?: number | null;
  raw_hash?: string | null;
}

const BATCH_STATEMENTS = 200;

const int = (v: unknown, def = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : def;
const nullableInt = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null;
const nullableText = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null;

function validate(raw: unknown): { ok: true; sale: SaleIn } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "not an object" };
  const s = raw as Record<string, unknown>;

  const saleId = typeof s.sale_id === "string" ? s.sale_id.trim() : "";
  if (!saleId || saleId.length > 40) return { ok: false, reason: "sale_id 非法" };

  const pool = String(s.source_pool || "");
  if (!SOURCE_POOLS.includes(pool as SourcePool)) return { ok: false, reason: `未知采集池 ${pool}` };
  const expected = POOL_PLATFORM[pool as SourcePool];
  const byPrefix = platformOfSaleId(saleId);
  // 池与 id 前缀冲突时拒收，不静默归类
  if (byPrefix && byPrefix !== expected) {
    return { ok: false, reason: `池 ${pool} 与 id 前缀 ${saleId.slice(0, 9)}… 冲突` };
  }

  const cardId = int(s.card_id, -1);
  if (cardId <= 0) return { ok: false, reason: "card_id 非法" };

  const price = int(s.sold_price, -1);
  if (price < 0) return { ok: false, reason: "sold_price 非法" };

  const soldAt = int(s.sold_at, 0);
  if (soldAt <= 0 || soldAt > 4_200_000_000) return { ok: false, reason: "sold_at 非法" };

  const badges = Array.isArray(s.badges)
    ? (s.badges as Record<string, unknown>[])
        .map((b) => ({
          id: int(b?.id, -1),
          level: (String(b?.level || "unknown") as BadgeLevel),
        }))
        .filter((b) => b.id > 0 && ["hof", "legend", "gold", "unknown"].includes(b.level))
    : [];

  const sale: SaleIn = {
    sale_id: saleId,
    source_pool: pool,
    card_id: cardId,
    player_id: nullableInt(s.player_id),
    player_name: nullableText(s.player_name),
    overall: nullableInt(s.overall),
    tier: nullableInt(s.tier),
    collection: nullableText(s.collection),
    theme: nullableText(s.theme),
    sold_price: price,
    buyout_value: int(s.buyout_value),
    bid_count: int(s.bid_count),
    avg_price: nullableInt(s.avg_price),
    sold_at: soldAt,
    badges,
    badge_count: int(s.badge_count, badges.length),
    hof_count: int(s.hof_count),
    legend_count: int(s.legend_count),
    gold_count: int(s.gold_count),
    foil: int(s.foil),
    is_original: int(s.is_original),
    serial_number: nullableInt(s.serial_number),
    max_number: nullableInt(s.max_number),
    raw_hash: nullableText(s.raw_hash),
  };
  return { ok: true, sale };
}

export async function handleIngest(req: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "body 不是合法 JSON" }, 400);
  }

  const salesRaw = body.sales;
  if (!Array.isArray(salesRaw) || salesRaw.length === 0) {
    return json({ ok: false, error: "sales 为空" }, 400);
  }
  if (salesRaw.length > 2000) {
    return json({ ok: false, error: "单批最多 2000 条" }, 413);
  }

  const now = Math.floor(Date.now() / 1000);
  const valid: SaleIn[] = [];
  const rejected: { sale_id?: string; reason: string }[] = [];

  for (const raw of salesRaw) {
    const r = validate(raw);
    if (r.ok) valid.push(r.sale);
    else rejected.push({ sale_id: (raw as Record<string, unknown>)?.sale_id as string, reason: r.reason });
  }

  // 同一批内先按 (pool, sale_id) 去重，避免自己跟自己撞主键
  const seen = new Set<string>();
  const deduped: SaleIn[] = [];
  for (const s of valid) {
    const k = `${s.source_pool}|${s.sale_id}`;
    if (seen.has(k)) { rejected.push({ sale_id: s.sale_id, reason: "批次内重复" }); continue; }
    seen.add(k);
    deduped.push(s);
  }

  // 重复提交很常见：增量每轮都会重扫边界那几条，补录重跑也会撞上已入库的记录。
  // D1 免费额度按「写入行数」计，已盖章的记录再写一遍徽章纯属白烧额度，
  // 所以先查这批 sale_id 各有多少行徽章，齐了就不再写；成交行本身仍走
  // INSERT OR IGNORE（幂等，不改已有行）。
  const badgeRows = new Map<string, number>();
  const allIds = deduped.map((s) => s.sale_id);
  for (let i = 0; i < allIds.length; i += 80) {
    const chunk = allIds.slice(i, i + 80);
    const rows = await env.DB.prepare(
      `SELECT sale_id, COUNT(*) AS n FROM auction_badges
        WHERE sale_id IN (${chunk.map(() => "?").join(",")}) GROUP BY sale_id`
    ).bind(...chunk).all();
    for (const row of rows.results || []) {
      const rec = row as { sale_id?: unknown; n?: unknown };
      if (rec.sale_id != null) badgeRows.set(String(rec.sale_id), Number(rec.n) || 0);
    }
  }

  let inserted = 0;
  let duplicates = 0;
  let badgesInserted = 0;

  // 分批执行：每批 BATCH_STATEMENTS 条语句，避免单次 invocation 过大
  let pending: D1PreparedStatement[] = [];
  let pendingKinds: ("sale" | "badge")[] = [];
  const runBatch = async () => {
    if (!pending.length) return;
    const out = await env.DB.batch(pending);
    // 语句是「一条成交 + 它的 N 条徽章」交错排的，必须按记录下来的类型判定，不能用下标猜
    for (let i = 0; i < out.length; i++) {
      const changes = (out[i].meta as { changes?: number } | undefined)?.changes ?? 0;
      if (pendingKinds[i] === "sale") {
        if (changes > 0) inserted++; else duplicates++;
      } else if (changes > 0) {
        badgesInserted++;
      }
    }
    pending = [];
    pendingKinds = [];
  };

  for (const s of deduped) {
    pending.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO auction_sales (
           sale_id, source_pool, platform, card_id, player_id, player_name, overall, tier,
           collection, theme, sold_price, buyout_value, bid_count, avg_price, sold_at,
           badge_count, hof_count, legend_count, gold_count, badge_mapping_version,
           foil, is_original, serial_number, max_number, source, raw_hash, created_at, updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(
        s.sale_id, s.source_pool, POOL_PLATFORM[s.source_pool as SourcePool], s.card_id,
        s.player_id, s.player_name, s.overall, s.tier, s.collection, s.theme,
        s.sold_price, s.buyout_value, s.bid_count, s.avg_price, s.sold_at,
        s.badge_count, s.hof_count, s.legend_count, s.gold_count, BADGE_MAPPING_VERSION,
        s.foil, s.is_original, s.serial_number, s.max_number,
        "2kdb:getSalesHistory", s.raw_hash, now, now
      )
    );
    pendingKinds.push("sale");

    const badges = s.badges || [];
    // 已入库且徽章行齐了 → 整条跳过，不重复烧写入额度
    if ((badgeRows.get(s.sale_id) ?? 0) >= badges.length) continue;
    for (const b of badges) {
      pending.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO auction_badges
             (source_pool, sale_id, badge_id, badge_level, badge_mapping_version, created_at)
           VALUES (?,?,?,?,?,?)`
        ).bind(s.source_pool, s.sale_id, b.id, b.level, BADGE_MAPPING_VERSION, now)
      );
      pendingKinds.push("badge");
    }

    if (pending.length >= BATCH_STATEMENTS) await runBatch();
  }
  await runBatch();

  // 运行记录（可选）
  const runId = typeof body.run_id === "string" ? body.run_id : "";
  if (runId) {
    await env.DB.prepare(
      `INSERT INTO collector_runs
         (run_id, collector_name, platform, started_at, finished_at,
          fetched_count, inserted_count, duplicate_count, failed_count, status, error_message)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(run_id) DO UPDATE SET
         finished_at = excluded.finished_at,
         fetched_count = excluded.fetched_count,
         inserted_count = excluded.inserted_count,
         duplicate_count = excluded.duplicate_count,
         failed_count = excluded.failed_count,
         status = excluded.status,
         error_message = excluded.error_message`
    ).bind(
      runId,
      String(body.collector || "history"),
      String(body.platform || (deduped[0]?.source_pool ?? "unknown")),
      int(body.started_at, now),
      now,
      salesRaw.length,
      inserted,
      duplicates,
      rejected.length,
      rejected.length ? (inserted ? "partial" : "failed") : "ok",
      rejected.length ? JSON.stringify(rejected.slice(0, 20)) : null
    ).run();
  }

  return json({
    ok: true,
    received: salesRaw.length,
    inserted,
    duplicates,
    badges_inserted: badgesInserted,
    failed: rejected.length,
    errors: rejected.slice(0, 20),
  });
}

/** POST /internal/run —— 记录一次采集运行（起止时间 / 状态），不需要带成交数据 */
export async function handleRunPut(req: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ ok: false, error: "body 不是合法 JSON" }, 400); }

  const runId = typeof body.run_id === "string" ? body.run_id.trim().slice(0, 120) : "";
  if (!runId) return json({ ok: false, error: "缺 run_id" }, 400);
  const platform = String(body.platform || "");
  if (platform && !SOURCE_POOLS.includes(platform as SourcePool)) {
    return json({ ok: false, error: "platform 非法" }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO collector_runs
       (run_id, collector_name, platform, started_at, finished_at,
        fetched_count, inserted_count, duplicate_count, failed_count, status, error_message)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(run_id) DO UPDATE SET
       finished_at = excluded.finished_at,
       fetched_count = excluded.fetched_count,
       inserted_count = excluded.inserted_count,
       duplicate_count = excluded.duplicate_count,
       failed_count = excluded.failed_count,
       status = excluded.status,
       error_message = excluded.error_message`
  ).bind(
    runId,
    String(body.collector || "history"),
    platform || "unknown",
    int(body.started_at, now),
    int(body.finished_at, now),
    int(body.fetched),
    int(body.inserted),
    int(body.duplicates),
    int(body.failed),
    String(body.status || "ok").slice(0, 20),
    typeof body.error === "string" ? body.error.slice(0, 500) : null
  ).run();

  return json({ ok: true });
}

/** GET /internal/state?collector=history-backfill&platform=pc */
export async function handleStateGet(url: URL, env: Env): Promise<Response> {
  const collector = url.searchParams.get("collector") || "";
  const platform = url.searchParams.get("platform") || "";
  if (!collector || !platform) return json({ ok: false, error: "缺 collector / platform" }, 400);

  const row = await env.DB.prepare(
    `SELECT collector_name, platform, cursor_value, last_success_at, last_full_scan_at, last_status, updated_at
       FROM collector_state WHERE collector_name = ? AND platform = ?`
  ).bind(collector, platform).first();

  return json({ ok: true, state: row ?? null });
}

/** POST /internal/state {collector, platform, cursor:{value,id}|null, status, full_scan?} */
export async function handleStatePut(req: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ ok: false, error: "body 不是合法 JSON" }, 400); }

  const collector = String(body.collector || "");
  const platform = String(body.platform || "");
  if (!collector || !SOURCE_POOLS.includes(platform as SourcePool)) {
    return json({ ok: false, error: "collector / platform 非法" }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  const cursorRaw = body.cursor;
  const cursor = cursorRaw ? JSON.stringify(cursorRaw) : null;
  const status = String(body.status || "ok");
  const fullScanAt = body.full_scan === true ? now : null;

  await env.DB.prepare(
    `INSERT INTO collector_state
       (collector_name, platform, cursor_value, last_success_at, last_full_scan_at, last_status, updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(collector_name, platform) DO UPDATE SET
       cursor_value = COALESCE(excluded.cursor_value, collector_state.cursor_value),
       last_success_at = CASE WHEN excluded.last_status = 'ok' THEN excluded.last_success_at ELSE collector_state.last_success_at END,
       last_full_scan_at = COALESCE(excluded.last_full_scan_at, collector_state.last_full_scan_at),
       last_status = excluded.last_status,
       updated_at = excluded.updated_at`
  ).bind(collector, platform, cursor, now, fullScanAt, status, now).run();

  return json({ ok: true });
}
