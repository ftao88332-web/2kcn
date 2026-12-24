/**
 * 数据库错误语义：把「额度/配额耗尽」与「其它上游故障」分开。
 *
 * 为什么需要单独一层：
 *   - D1 免费额度用尽时返回的是普通 Error（message 里是官方英文文案，code 7500），
 *     不是可 instanceof 的类型，只能按文案特征识别；
 *   - 额度类错误会在 UTC 00:00 自动恢复，属于「可等待恢复」，必须给 503 + Retry-After，
 *     而不是与未知故障一样压成 502 upstream error；
 *   - 前端需要有可读文案，不能只抛一个 error 码。
 */

/** D1 官方额度文案里稳定出现的片段（小写匹配） */
const QUOTA_HINTS = [
  "exceeded d1's free tier",
  "daily row read limit",
  "daily row write limit",
  "exceeded the daily",
];

/** 是否属于「额度耗尽、等重置可恢复」类错误 */
export function isQuotaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  return QUOTA_HINTS.some((hint) => msg.includes(hint));
}

/** D1 免费额度按 UTC 日计算，重置点是下一个 00:00 UTC */
function nextResetSeconds(nowMs: number): number {
  const now = Math.floor(nowMs / 1000);
  const dayStart = Math.floor(now / 86400) * 86400;
  return Math.max(60, dayStart + 86400 - now);
}

/** 503 降级响应：Retry-After + 可读文案，且明确不缓存 */
export function quotaResponse(nowMs: number = Date.now()): Response {
  const retryAfter = nextResetSeconds(nowMs);
  const resetAt = new Date((Math.floor(nowMs / 1000 / 86400) + 1) * 86400 * 1000).toISOString();
  const hours = Math.max(1, Math.ceil(retryAfter / 3600));
  const body = {
    ok: false,
    db: "error",
    error: "db_quota_exceeded",
    message:
      `成交库今日行读额度已用尽，约 ${hours} 小时后（UTC 00:00 / 北京时间 08:00）自动恢复；` +
      `这段时间成交历史与价格统计暂不可用，卡面与属性数据不受影响。`,
    retry_after: retryAfter,
    retry_at: resetAt,
  };
  return new Response(JSON.stringify(body), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "retry-after": String(retryAfter),
    },
  });
}

/** 其它上游故障：保持原有 502 语义不变（未知原因，不承诺恢复时间） */
export function upstreamErrorResponse(): Response {
  return new Response(JSON.stringify({ ok: false, db: "error", error: "upstream error" }), {
    status: 502,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
