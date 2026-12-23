/**
 * 常量与鉴权。
 * 写入接口只认 INGEST_TOKEN（GitHub Actions Secret），查询接口公开但限流分页。
 */

export interface Env {
  DB: D1Database;
  INGEST_TOKEN: string;
  /** 允许的前端来源，逗号分隔；留空则不写 CORS 头（同域部署时不需要） */
  ALLOWED_ORIGIN?: string;
  /** 边缘缓存总开关："false"/"0"/"off" 关闭，缺省开启。线上出问题时可临时关掉只读缓存排查 */
  CACHE_ENABLED?: string;
}

export const BADGE_MAPPING_VERSION = "2k27-v1";

/** 采集池白名单 */
export const SOURCE_POOLS = ["pc", "xbox", "consoles", "playstation"] as const;
export type SourcePool = (typeof SOURCE_POOLS)[number];

/** 池 → 平台。xbox 池实测与 pc 同批，consoles 池实测与 playstation 同批 */
export const POOL_PLATFORM: Record<SourcePool, "pc" | "consoles"> = {
  pc: "pc",
  xbox: "pc",
  consoles: "consoles",
  playstation: "consoles",
};

/** 已知 id 前缀 → 平台。用于校验池归类，冲突即拒收 */
export function platformOfSaleId(saleId: string): "pc" | "consoles" | null {
  if (saleId.startsWith("360287970")) return "pc";
  if (saleId.startsWith("720575940") || saleId.startsWith("288230376")) return "consoles";
  if (saleId.startsWith("144115188") || saleId.startsWith("216172782")) return "consoles";
  // 短 id（7 位数）实测都是主机池
  if (/^\d{5,9}$/.test(saleId)) return "consoles";
  return null;
}

export function corsHeaders(env: Env, requestOrigin?: string | null): Record<string, string> {
  const list = (env.ALLOWED_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!list.length) return {};

  // 只回显白名单内的来源：多域名（线上 + 本地开发）都能用，且不会放开给任意站点
  const origin = requestOrigin && list.includes(requestOrigin) ? requestOrigin : list[0];
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "content-type,authorization",
    "Vary": "Origin",
  };
}

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 校验写入令牌；不通过直接返回 401，通过返回 null */
export function guardIngest(req: Request, env: Env): Response | null {
  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!env.INGEST_TOKEN) return json({ ok: false, error: "INGEST_TOKEN 未配置" }, 500);
  if (!token || !safeEqual(token, env.INGEST_TOKEN)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  return null;
}
