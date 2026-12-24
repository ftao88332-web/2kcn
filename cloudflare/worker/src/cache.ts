/**
 * 只读查询接口的缓存层（Cloudflare Cache API）。
 *
 * 为什么不用浏览器 Cache-Control：
 *   - 前端是静态导出站 + 独立 API 域名，浏览器缓存会把陈旧价格写死在用户机器上，出问题无法远程纠正；
 *   - 因此「缓存」只存在于 Worker 边缘，对外一律 Cache-Control: no-store，
 *     浏览器每次都会真的来问边缘，边缘命中就 0 次 D1 查询。
 *
 * CORS 顺序：
 *   corsHeaders() 会回显 Origin 并带 Vary: Origin，如果把带 CORS 头的响应塞进缓存，
 *   缓存会被 Origin 打碎（每个源一份副本）。所以缓存的是「内层响应」（不含 CORS），
 *   命中后 clone 再交给 index.ts 统一补 CORS 头。
 */
import type { Env } from "./auth";
import { isQuotaError, quotaResponse, upstreamErrorResponse } from "./db-errors";

export type CacheState = "HIT" | "MISS" | "STALE" | "BYPASS" | "OFF" | "UNAVAILABLE";

const CACHE_HOST = "https://cache.2kcardlab.top";
const CACHE_NS = "/v1";
/** 备份条目保留时长：上游故障时用它降级，比正常 TTL 长很多 */
const STALE_TTL = 3600;
/** 时间参数归一化粒度（秒）：让「同一分钟内不同秒数」的请求共用一份缓存 */
const TIME_BUCKET = 60;

/** health / stats / 单卡 history 的缓存时长 */
export const TTL = {
  health: 60,
  stats: 60,
  cardHistory: 60,
} as const;

/** 单卡 history 会影响结果的筛选参数（必须全进缓存键） */
const CARD_HISTORY_PARAMS = [
  "platform", "source_pool", "has_badges", "badge_level",
  "min_price", "max_price", "date_from", "date_to", "overall_min",
  "window", "page_size", "cursor",
];
const STATS_PARAMS = ["platform", "from", "to", "window"];
const TIME_PARAMS = new Set(["from", "to", "date_from", "date_to"]);

export function cacheEnabled(env: Env): boolean {
  const v = (env.CACHE_ENABLED ?? "true").trim().toLowerCase();
  return !(v === "0" || v === "false" || v === "off" || v === "no");
}

export interface CachePlan {
  key: Request;
  ttl: number;
  /** 上游失败时是否允许用旧副本兜底（默认允许）。
   *  health 必须为 false：用 1 小时前的「健康」冒充现在健康，比报错更有害。 */
  staleFallback?: boolean;
}

function normalizeTime(raw: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return raw;
  return String(Math.floor(n / TIME_BUCKET) * TIME_BUCKET);
}

function buildKey(path: string, url: URL, allow: string[]): Request {
  const params: [string, string][] = [];
  const hasWindow = allow.includes("window") && url.searchParams.get("window");
  for (const name of allow) {
    const raw = url.searchParams.get(name);
    if (raw == null || raw === "") continue;
    // window 已经表达了时间范围，就不再混入精确到秒的 from/date_from，
    // 否则键永远不命中（前端原先每次请求都会重新算 from）。
    if (hasWindow && (name === "from" || name === "date_from")) continue;
    params.push([name, TIME_PARAMS.has(name) ? normalizeTime(raw) : raw]);
  }
  params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  return new Request(`${CACHE_HOST}${CACHE_NS}${path}${qs ? `?${qs}` : ""}`, { method: "GET" });
}

/**
 * 哪些 GET 可以缓存：
 *  - /api/health
 *  - /api/cards/{id}/stats
 *  - /api/cards/{id}/history
 * 其余（/api/history 自由参数、/api/summary、/api/badges/...）一律不缓存，
 * 避免「任意参数组合」把缓存撑爆或串味。
 */
export function planFor(path: string, url: URL): CachePlan | null {
  // health?full=1 会真的去扫全表（运维/排障用），必须绕开缓存，否则会被 60 秒的轻量副本顶掉
  if (path === "/api/health") {
    if (url.searchParams.get("full") === "1") return null;
    // 命中时只代表「60 秒内的读数」，index.ts 会把 db 标成 unknown，不冒充实时健康
    return { key: buildKey(path, url, []), ttl: TTL.health, staleFallback: false };
  }
  if (/^\/api\/cards\/\d+\/stats$/.test(path)) {
    return { key: buildKey(path, url, STATS_PARAMS), ttl: TTL.stats };
  }
  if (/^\/api\/cards\/\d+\/history$/.test(path)) {
    return { key: buildKey(path, url, CARD_HISTORY_PARAMS), ttl: TTL.cardHistory };
  }
  return null;
}

function cloneHeaders(src: Headers): Headers {
  const h = new Headers();
  src.forEach((v, k) => {
    const key = k.toLowerCase();
    if (key === "cache-control" || key === "set-cookie" || key === "vary") return;
    if (key.startsWith("access-control-")) return;
    h.set(k, v);
  });
  return h;
}

/** 对外响应：不缓存到浏览器 */
function clientResponse(body: BodyInit | null, hit: Response, state: CacheState): Response {
  const headers = cloneHeaders(hit.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-cache", state);
  const cachedAt = hit.headers.get("x-cached-at");
  if (cachedAt) headers.set("x-cached-at", cachedAt);
  return new Response(body, { status: hit.status, headers });
}

function withTiming(res: Response, ttl: number): Response {
  const headers = cloneHeaders(res.headers);
  headers.set("cache-control", `public, max-age=${ttl}`);
  headers.set("x-cached-at", String(Date.now()));
  return new Response(res.body, { status: res.status, headers });
}

/**
 * 缓存主流程。load() 只在未命中时执行。
 * 只缓存 200；4xx/5xx 一律不写缓存（避免把一次瞬时失败固化 60 秒）。
 * 上游抛错或返回 5xx 时，若有备份条目则回退 STALE。
 */
export async function serveCached(
  ctx: ExecutionContext | undefined,
  plan: CachePlan,
  load: () => Promise<Response>,
): Promise<{ res: Response; state: CacheState }> {
  const store = typeof caches !== "undefined" ? caches.default : undefined;
  if (!store) {
    return { res: await load(), state: "UNAVAILABLE" };
  }

  const staleKey = new Request(`${plan.key.url}${plan.key.url.includes("?") ? "&" : "?"}__stale=1`, { method: "GET" });

  let hit: Response | undefined;
  try {
    hit = await store.match(plan.key);
  } catch {
    hit = undefined;
  }
  if (hit) return { res: clientResponse(hit.body, hit, "HIT"), state: "HIT" };

  let fresh: Response;
  try {
    fresh = await load();
  } catch (err) {
    // 额度耗尽与未知故障分开：前者 503 + Retry-After（等 UTC 00:00 恢复），后者保持 502
    fresh = isQuotaError(err) ? quotaResponse() : upstreamErrorResponse();
  }

  if (fresh.status !== 200) {
    // 失败：尝试降级到旧副本（health 例外，不让旧读数冒充现在的健康状态）
    let stale: Response | undefined;
    if (plan.staleFallback !== false) {
      try {
        stale = await store.match(staleKey);
      } catch {
        stale = undefined;
      }
    }
    if (stale) return { res: clientResponse(stale.body, stale, "STALE"), state: "STALE" };
    const direct = clientResponse(fresh.body, fresh, "MISS");
    return { res: direct, state: "MISS" };
  }

  const payload = fresh.clone();
  const toStore = withTiming(payload, plan.ttl);
  const backup = withTiming(toStore.clone(), STALE_TTL);
  const put = Promise.all([
    store.put(plan.key, toStore),
    store.put(staleKey, backup),
  ]).catch(() => undefined);
  if (ctx?.waitUntil) ctx.waitUntil(put);
  else await put;

  return { res: clientResponse(fresh.body, fresh, "MISS"), state: "MISS" };
}
