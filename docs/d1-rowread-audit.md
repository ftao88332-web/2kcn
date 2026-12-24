# D1 行读审计：成交接口 502 的真实原因

周期：D1 可靠性专项（第一轮：只读取证）
日期：2026-12-24（UTC）
结论先行：**99.9% 的行读来自一条 ingest 去重查询，它在 `auction_badges` 上做全表扫描；跟公开 API 流量、跟 S1–S5 无关。**

## 1. 事故现象

2026-12-24 约 07:00 UTC 起，所有单卡接口开始返回：

```
HTTP/1.1 502 Bad Gateway
X-Cache: MISS
X-D1-Rows: 0
Server-Timing: db;dur=148.0;desc="q=1 rows≈0"
{"ok":false,"error":"upstream error"}
```

- 抽样 6 张卡 × 2 个接口（`stats`、`history`）共 12 次，全部 502。
- `/api/health` 当时仍 200，但头部是 `X-Cache: HIT`、`X-D1-Rows: 0` —— **命中的是 60 秒边缘缓存，不是在证明 D1 健康**。
- `wrangler d1 execute` 直连给出决定性原因：

```
Your account has exceeded D1's free tier daily row read limit.
Upgrade to a paid plan or wait until tomorrow (midnight UTC).
[code: 7500]
```

即：免费额度「每日行读」已用尽，重置时间 **00:00 UTC**（北京时间 08:00）。

## 2. 取证结果：行读到底被谁吃了

`wrangler d1 insights 2kcardlab-history --sort-by reads --timePeriod 1d`（最近 24 小时，共 15 类语句）：

| # | 语句 | 24h 行读 | 占比 | 执行次数 | 单次平均行读 | 单次耗时 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `SELECT sale_id, COUNT(*) FROM auction_badges WHERE sale_id IN (80 个) GROUP BY sale_id` | **18,857,062** | **99.90%** | 66 | **285,713** | 75.6 ms |
| 2 | `INSERT OR IGNORE INTO auction_badges …` | 11,855 | 0.06% | 11,855 | 1 | 0.03 ms |
| 3 | `SELECT … FROM auction_sales WHERE …`（导出/游标） | 2,593 | 0.01% | 18 | 144 | 5.2 ms |
| 4 | 单卡 stats 分桶聚合（S2 合并单扫） | 1,600 | 0.01% | 69 | 23 | 2.4 ms |
| 5 | 单卡 stats（旧形态） | 1,025 | 0.01% | 35 | 29 | 8.0 ms |

合计约 **18.88M 行**，其中 18.86M 来自第 1 条。第 2～5 名加起来不到 1.7 万行。

**这一条数据同时回答了两个问题：**

- 「是不是 S1–S5 之后单次 228 行被调用量放大？」→ 不是。公开 API 的单卡 stats 单次只读 23 行，24 小时累计 1,600 行。
- 「是不是爬虫/外部流量刷爆额度？」→ 不是。所有对外查询加起来占比 0.02%。

## 3. 放大机制：一次采集 = 一次全表扫描

代码位置：`cloudflare/worker/src/ingest.ts:151-163`

```ts
const badgeRows = new Map<string, number>();
const allIds = deduped.map((s) => s.sale_id);
for (let i = 0; i < allIds.length; i += 80) {
  const chunk = allIds.slice(i, i + 80);
  const rows = await env.DB.prepare(
    `SELECT sale_id, COUNT(*) AS n FROM auction_badges
      WHERE sale_id IN (${chunk.map(() => "?").join(",")}) GROUP BY sale_id`
  ).bind(...chunk).all();
  ...
}
```

这段是「徽章行是否已齐」的幂等预检（避免重复写徽章烧写入额度，本身目的正确）。问题在索引：

`cloudflare/migrations/0001_auction_history.sql` 里 `auction_badges` 的索引只有

```sql
CREATE TABLE auction_badges (
    source_pool TEXT, sale_id TEXT, badge_id INTEGER, badge_level TEXT,
    ...
    PRIMARY KEY (source_pool, sale_id, badge_id)          -- 前导列是 source_pool
);
CREATE INDEX idx_badges_level ON auction_badges(badge_id, badge_level, sale_id);
```

两条索引的前导列分别是 `source_pool` 和 `badge_id`，而查询只按 `sale_id` 过滤 → **无法定位，只能整表（整索引）扫一遍**。

本地用 `node:sqlite` 复现（28.8 万行徽章数据，模拟线上一笔成交约 24 枚徽章）：

| | 执行计划 | 单次耗时 |
| --- | --- | --- |
| 现状 | `SCAN auction_badges USING COVERING INDEX idx_badges_level`（+ `USE TEMP B-TREE FOR GROUP BY`） | 109.4 ms |
| 加索引后 | `SEARCH auction_badges USING COVERING INDEX idx_badges_sale (sale_id=?)` | 0.47 ms |

单次行读从「整表 ≈ 285,713 行」降到「80 笔 × 约 24 枚 ≈ 1,920 行」，**约 149 倍**。

调用链：`.github/workflows/history-incremental.yml` 每 15 分钟跑一次（`7,22,37,52 * * * *`，96 次/天），每次提交的成交按 80 个 sale_id 一组切块查询 → 每块一次全表扫。24 小时观测到 66 次执行，即 66 次全表扫。

## 4. 时间线推断（说明为什么是今天爆）

- 每次全表扫 ≈ 285,713 行；免费额度 5M 行/天。
- 单个 UTC 日只要跑到 **约 17 次**预检就耗尽额度 —— 按 15 分钟一次，大概在 UTC 日开始的 **4～5 小时内**。
- 观测窗口内 24h 累计 18.86M 行读，是免费额度的 3.8 倍，说明昨天与今天都在超；今天 UT​C 约 07:00 之后对外接口彻底 502。

**这不是新 bug，是一直存在，只是随着 `auction_badges` 变大（现在单次扫描 ≈ 285,713 行）才稳定越线。** 表只会继续长，不修就会天天复现。

一处需要如实标注的口径差异：insights 的 24h 聚合行读（18.86M）明显高于官方「5M/天」额度，两者口径不完全等价（insights 按语句聚合、额度按账户日切）。所以「今天具体在第几次预检耗尽」我只能给区间推断，不能给精确到分钟的曲线——小时级曲线需要 Cloudflare GraphQL Analytics，wrangler 不提供。

## 5. 影响面（当前线上）

- 详情页「成交历史 / 当前行情」：502 → 显示降级。
- 行情页依赖成交库的部分：502；快照部分（读静态 `prices.json`）正常。
- 卡库页静态部分：正常（不依赖 D1）。
- 采集侧：ingest 的写会继续 502，今天的成交数据写不进库，游标不推进（会在额度恢复后由增量补回，但当天可能形成缺口的重扫压力）。

## 6. 修复方案（按用户要求分三步，先不升级付费版）

### 第 1 步：加索引（唯一必须的止血动作）

新增迁移 `cloudflare/migrations/0002_badges_sale_index.sql`：

```sql
-- 单卡徽章预检 / 按 sale_id 反查：原索引前导列是 source_pool 与 badge_id，
-- 只按 sale_id 过滤会整表扫（实测单次 285,713 行读）。补一条以 sale_id 打头的索引。
CREATE INDEX IF NOT EXISTS idx_badges_sale ON auction_badges(sale_id);
```

- 建索引本身要读一遍表（≈285,713 行，约当日额度的 6%），**所以现在执行会被额度拦住，必须在 00:00 UTC 重置后立刻做**。
- 之后每日行读预估：66 次 × 1,920 ≈ **12.7 万行/天**，占 5M 额度的 **2.5%**，余量约 39 倍。
- 不动表结构、不动写入链路、不改任何 SQL 语义。

### 第 2 步：错误语义与健康检查（可独立于索引做）

- `cache.ts:150-157` 把 `load()` 抛出的任何异常压成 `502 {"error":"upstream error"}`。需要区分：
  - D1 额度/配额错误 → `503` + `Retry-After`（按到下一个 00:00 UTC 计算）+ 可读文案（如「成交库今日额度已用尽，X 小时后恢复」）；
  - 其它上游错误 → 保留 5xx，但把错误类别带进 body。
- `/api/health`：
  - 现在只读 `collector_state` 且永远 `ok: true`，缓存命中时更是「假健康」；
  - 应区分 `db: "ok" | "unknown" | "error"`，D1 查询失败时返回 503 或 `ok:false`；
  - 缓存命中时把 `db` 标为 `unknown`（或带上 `cached_at`），不再用缓存冒充健康。

### 第 3 步：限流与预警（防止下一个放大器）

- 对公开只读接口按 IP 限流（Cloudflare Rate Limiting 规则或 Worker 侧计数），匿名高频直接 429。
- 增加行读预算守卫：单请求 `rows` 超过阈值（例如 > 20,000）就在响应与日志里标记异常，便于第一时间发现「某条查询又开始全表扫」。
- 额度预警：在 Cloudflare 侧配置 D1 行读用量告警，阈值设在 60%～70%，而不是等耗尽。

## 7. 与验收标准的对应

| 用户验收项 | 本轮结论 |
| --- | --- |
| 查清至少一个占主要读量的来源 | ✅ 单条 ingest 预检查询占 99.90%（18,857,062 / 18,875,289） |
| 正常流量下全天留有余量 | ✅ 预估修复后 12.7 万行/天 ≈ 额度的 2.5% |
| 定时任务不会重复放大读取 | ⏳ 需第 1 步上线后观察一个 UTC 日的 insights 排名 |
| D1 故障时健康检查能真实报警 | ❌ 尚未实现（第 2 步） |
| 先不升级付费版、不盲目停采集 | ✅ 本轮未升级、未停采集、未改任何线上配置 |

## 8. 本轮未做的事（明确边界）

- 没改任何代码、没建索引、没改 Worker、没动迁移文件、没改工作流、没碰 D1。
- 没升级 Cloudflare 套餐。
- 没拿到小时级增长曲线（工具限制，见第 4 节）。
- 手机卡库改造仍排在 D1 专项之后。
