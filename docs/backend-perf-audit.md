# 2K Card Lab 后端性能专项 · 第一阶段只读审计

- 审计日期：2026-12-23
- 审计对象：仓库 `ftao88332-web/2kcn`，本地 `E:\wy\2k`，HEAD `c8ac91b5`
- 线上：`https://2kcardlab.top`、`https://api.2kcardlab.top`
- 本轮性质：**只读**。未改代码、未写库、未迁移、未改 Actions、未部署。

---

## 0. 结论摘要（先看这五条）

1. **单次详情页访问的 D1 行读约 10.5 万行，其中 99.5% 来自一个接口**：`GET /api/health` 的 `SELECT COUNT(*), MAX(created_at), MAX(sold_at) FROM auction_sales`（`src/index.ts:38-46`）。按当前 105,167 行，免费额度 500 万行/天 ÷ 10.5 万 ≈ **每天 47 次详情页访问就会打满**，与 12/17 全站 500 完全对得上。
2. **详情页一次加载发 4 个 API 请求、共 12 条 SQL**，其中 `stats` 被调用两次（两个平台各一次），每次内部跑 5 条聚合 SQL，**同一批行被重复扫描**。
3. **缓存现在加了也不会命中**：前端用 `date_from = now - 24h`（精确到秒，`auction-history.tsx:48`），缓存键每秒钟都不同。必须先做参数归一（`window=24h|7d`）。
4. **修复顺序必须是「先降基数、再上缓存」**：把 health 从 10.5 万行降到个位数行、把 stats 从 10 条 SQL 合成 1 条之后，单次访问 ≈ 116 行，缓存只是保险而不是救命。
5. 只做缓存不改 SQL，本质上是把「105,167 行/次」变成「105,167 行/分钟/colo」，**仍然超额度**。这一点决定了改造的重点在查询本身。

---

## 1. 审计范围与实际读过的文件

| 文件 | 行数 | 读了什么 |
|---|---|---|
| `cloudflare/worker/src/index.ts` | 72 | 路由分发、health 内联 SQL、try/catch、CORS 施加顺序 |
| `cloudflare/worker/src/auth.ts` | 67 | `Env`、`corsHeaders`、`guardIngest`、池/平台映射 |
| `cloudflare/worker/src/ingest.ts` | 318 | 幂等写入、批次与查询次数、游标、运行记录 |
| `cloudflare/worker/src/history.ts` | 156 | 三个查询处理器、游标/offset、分页上限 |
| `cloudflare/worker/src/stats.ts` | 98 | 5 条聚合 SQL、`summary` |
| `cloudflare/worker/src/export.ts` | 49 | keyset 导出 |
| `cloudflare/worker/wrangler.toml` | 16 | 域名、D1 绑定、变量、secret |
| `cloudflare/migrations/0001_auction_history.sql` | 86 | 4 张表 + 7 个索引 |
| `site/lib/history-api.ts` | 230 | 请求封装、超时、AbortSignal、响应类型 |
| `site/components/auction-history.tsx` | 163 | 详情页实际请求数与触发时机 |
| `site/components/player/price-block.tsx` | 全文 | 价格来自 `prices.json`（非 API） |
| `site/lib/use-prices.ts` | 64 | `prices.json` 5 分钟 TTL |

**实测（2026-12-23 14:32 CST，均为真实线上调用）**

| 调用 | 结果 | 耗时 |
|---|---|---|
| `GET /api/health` | `sales=105167`，`last_sync=1797988552` | 629 ms |
| `GET /api/cards/2757210/stats?platform=consoles&from=now-24h` | total 79 | 328 ms |
| `GET /api/cards/2757210/stats?platform=pc&from=now-24h` | total 14 | 330 ms |
| `GET /api/cards/2757210/stats?platform=pc&from=now-7d` | total 90 | 303 ms |
| `GET /api/cards/2757210/history?platform=consoles&date_from=now-24h&page_size=20` | count 20，has_more true | 242 ms |

---

## 2. 现有 API 完整清单

### 2.1 公开读接口

| # | 路径 | 方法 | 参数（代码实际读取） | SQL 条数 | 扫描范围 | 前端是否在用 |
|---|---|---|---|---|---|---|
| 1 | `/api/health` | GET | 无 | **1** | `auction_sales` 全表（COUNT + 两个 MAX） | 是（详情页每次） |
| 2 | `/api/summary` | GET | `platform` | **2** | 全表聚合 + 近 24h 聚合 | **否**（`fetchSummary` 已无调用方） |
| 3 | `/api/history` | GET | `card_id, source_pool, platform, has_badges, badge_level, min_price, max_price, date_from, date_to, overall_min, sort, cursor, offset, page_size` | **1** | 取决于过滤；无过滤时走 `idx_sales_time` | **否**（`fetchHistory` 已无调用方） |
| 4 | `/api/cards/{id}/history` | GET | 同上（`sort` 不生效，固定 `sold_at DESC`）+ `cursor, page_size` | **1** | `idx_sales_card_time` 范围扫描 | 是（详情页每次） |
| 5 | `/api/cards/{id}/stats` | GET | `platform, from, to` | **5** | 同卡同时段范围扫描 ×5 | 是（详情页每次 ×2） |
| 6 | `/api/badges/{id}/history` | GET | `level, page_size, offset` | **1** | `auction_badges` join `auction_sales` + 排序 | 否 |

### 2.2 内部写接口（需 `Bearer INGEST_TOKEN`）

| # | 路径 | 方法 | SQL 条数 | 说明 |
|---|---|---|---|---|
| 7 | `/internal/ingest` | POST | `1 + ceil(N/80) + ceil(语句数/200) + 0..1` | N ≤ 2000 条成交；徽章查询按 80 个 id 一组 |
| 8 | `/internal/run` | POST | 1 | 采集运行记录 upsert |
| 9 | `/internal/state` | GET | 1 | 读游标 |
| 10 | `/internal/state` | POST | 1 | 写游标 |
| 11 | `/internal/export` | GET | 1 | 备份导出，keyset 分页 ≤500 |

### 2.3 响应结构（读接口，均为 JSON）

```text
GET /api/health
{ ok, sales, last_sync, last_sale }

GET /api/summary[?platform=]
{ ok, total:{sales,min_price,avg_price,last_sold_at,cards,with_badges}, last_24h:{sales,avg_price} }

GET /api/history | /api/cards/{id}/history
{ ok, count, has_more, next_cursor, next_offset, items:[SaleRow],
  card_id }   // card 版多 card_id，无 next_offset

GET /api/cards/{id}/stats
{ ok, card_id, platform, from,
  total:{sales,last_sold_at},
  by_platform:[{platform,sales,min_price,max_price,avg_price,with_badges,last_sold_at}],
  by_badge_bucket:[{bucket,sales,avg_price}],
  hof_compare:{ with_hof:{sales,avg_price}|null, without_hof:{...}|null, note } }

GET /api/badges/{id}/history
{ ok, badge_id, items:[{sale_id,source_pool,platform,card_id,player_name,overall,
                        sold_price,sold_at,badge_count,badge_level}] }
```

---

## 3. 每个 API 的 SQL 数量与查询成本

### 3.1 逐接口

**1) `/api/health` — 1 条 SQL，成本 O(全表)**

```sql
SELECT COUNT(*) AS sales, MAX(created_at) AS last_sync, MAX(sold_at) AS last_sale
FROM auction_sales
```

- `COUNT(*)` 必须遍历整表（或最小索引）→ 约 **105,167 行读**。
- `MAX(created_at)`：`created_at` **无索引** → 只能全扫描（无法借力）。
- `MAX(sold_at)`：有 `idx_sales_time`，可 O(1) 取末尾，但和 COUNT 同一条 SQL 里，不能省整体代价。
- 前端只用 `last_sync`（`auction-history.tsx:101,110`），**`sales` 与 `last_sale` 详情页完全没用到**。

**2) `/api/summary` — 2 条 SQL，成本 O(全表) + O(24h 行数)**
目前**无调用方**，成本为 0；但第三轮市场页一旦启用，会变成每次刷新 10 万行级。

**3) `/api/history` — 1 条 SQL**
`ORDER BY sold_at DESC, sale_id DESC LIMIT page_size+1`，无过滤时走 `idx_sales_time`，只读约 51 行。
价格排序（`price_desc/asc`）使用 `OFFSET`，扫描量 = `offset + page_size`，深翻页会线性增长。
参数空间无界（14 个可选参数），**不适合做 URL 键缓存**。

**4) `/api/cards/{id}/history` — 1 条 SQL**
`WHERE card_id = ? [AND platform = ?] [AND sold_at >= ?] ORDER BY sold_at DESC, sale_id DESC LIMIT 21`，走 `idx_sales_card_time`。
实测：约 21 行读，242 ms（含冷启动网络）。

**5) `/api/cards/{id}/stats` — 5 条 SQL，同一个 WHERE 扫 5 遍**

| # | SQL | 作用 |
|---|---|---|
| 1 | `GROUP BY platform` 的 COUNT/MIN/MAX/AVG/SUM/MAX(sold_at) | `by_platform` |
| 2 | `CASE badge_count ... GROUP BY bucket` | `by_badge_bucket` |
| 3 | `COUNT/AVG ... AND hof_count > 0` | `hof_compare.with_hof` |
| 4 | `COUNT/AVG ... AND hof_count = 0` | `hof_compare.without_hof` |
| 5 | `COUNT(*), MAX(sold_at)` | `total` |

- 5 条 SQL 的 `WHERE` 完全相同（`card_id` + `platform` + 时间窗），**同一批行被扫 5 次**。
- 实测 79 行 → 约 395 行读；14 行 → 70 行读。
- 注意：`total` 也带 `platform` 过滤（`stats.ts:47-52`），所以 `total.sales` 是「当前平台」而不是「全部」——命名与语义不符，是后续易踩的坑（前端 `history-stats.tsx:31` 正是按「当前端成交数」用的）。

**6) `/api/badges/{id}/history` — 1 条 SQL，成本取决于徽章普及度**

```sql
FROM auction_badges b JOIN auction_sales s
  ON s.source_pool = b.source_pool AND s.sale_id = b.sale_id
WHERE b.badge_id = ? [AND b.badge_level = ?]
ORDER BY s.sold_at DESC LIMIT ? OFFSET ?
```

- `idx_badges_level(badge_id, badge_level, sale_id)` 能定位徽章行，但**按 `sold_at` 排序没有索引支撑**（`sold_at` 在被 join 的表上）→ 需要临时 B-tree 排序，行数大时明显。
- 热点徽章（例如黄金/名人堂常见徽章）可能命中数千到数万行。当前前端未使用，属**潜在成本**。

**内部写入侧**

- `/internal/ingest`：`1` 次批量查徽章（每 80 个 sale_id 一条）+ `ceil(语句数/200)` 次 `DB.batch()` +（可选）1 次 run upsert。
- 上限 2000 条/批（`ingest.ts:123`）；最坏情况（每条 5 枚徽章）= 12,000 条语句 = 60 个 batch + 25 次查找 ≈ **85 条查询**，而 Workers Free 的「每次调用查询数」上限是 **50**（Cloudflare 限制表）。当前采集实际批更小，尚未触发，但这是配置层面的天花板。

### 3.2 详情页一次访问的行读总账（实测基数）

| 请求 | SQL | 行读估算 |
|---|---|---|
| `/api/health` | 1 | ~105,167 |
| `/api/cards/{id}/stats?platform=consoles` | 5 | 5 × 79 ≈ 395 |
| `/api/cards/{id}/stats?platform=pc` | 5 | 5 × 14 ≈ 70 |
| `/api/cards/{id}/history` | 1 | ~21 |
| **合计** | **12** | **≈ 105,653** |

- 免费额度 5,000,000 / 105,653 ≈ **47 次访问/天**。
- 12/17 报错 `D1_ERROR: exceeded daily row read limit` 与这个量级完全吻合（再叠加爬虫与静态页抓取时的 API 调用）。

---

## 4. 详情页请求链路图

```
浏览器 GET /player/{id}/
│
├─ HTML（SSG，17 KB gzip）——Hero / 属性 / 徽章 / 动作包 / 热区 全在 HTML 里，0 次 API
│
├─ [静态] GET /data/prices.json            676 KB（gzip 117 KB）  → PriceBlock 主机/PC 现价
│           （5 分钟 TTL，lib/use-prices.ts:52）
│
└─ AuctionHistoryPanel 挂载（components/auction-history.tsx:46-81）
   │  Promise.all 4 个并发请求，切平台/切时间窗/重试都会重发（全量 4 条）
   │
   ├─① GET api/cards/{id}/history?platform=consoles&date_from=<now-24h>&page_size=20&sort=time_desc   1 SQL / ~21 行
   ├─② GET api/cards/{id}/stats?platform=consoles&from=<now-24h>                                      5 SQL / ~395 行
   ├─③ GET api/cards/{id}/stats?platform=pc&from=<now-24h>                                            5 SQL / ~70 行
   └─④ GET api/health                                                                                 1 SQL / ~105,167 行  ← 99.5%
```

- 「加载更多」再发 1 条 `/api/cards/{id}/history`（带 cursor），只 +21 行。
- 切换平台或时间窗 = 再来一轮 4 条。

---

## 5. 关键问题清单（按影响排序）

| # | 问题 | 证据 | 影响 |
|---|---|---|---|
| P0-1 | `health` 每次全表 COUNT | `index.ts:38-46` | 占单页成本的 99.5%，直接导致额度打满 |
| P0-2 | `stats` 同一 WHERE 扫 5 遍 | `stats.ts:33-72` | 5 倍冗余行读；两次调用再翻倍 |
| P0-3 | 双平台各调一次 stats | `auction-history.tsx:57-59` | 同一批行被扫 10 遍；请求数 +1 |
| P0-4 | `date_from` 精确到秒 | `auction-history.tsx:48,87` | 任何 URL 键缓存都不会命中 |
| P1-1 | 无任何缓存层 | `src/*.ts` 全文无 `Cache-Control` / `caches.default` | 所有静态性很强的数据每次全量回源 |
| P1-2 | CORS 在响应构造之后统一 set | `index.ts:64-68` + `auth.ts:44-58`（含 `Vary: Origin`） | 若直接缓存带 CORS 的响应，会按 Origin 碎片化；须「缓存内层 + 命中后加头」 |
| P1-3 | `fetch` 没有 `ctx` 参数 | `index.ts:24` `async fetch(req, env)` | 无法 `waitUntil` 做后台刷新/降级 |
| P1-4 | 无请求超时/降级 | 全文无定时器、无 `Promise.race` | 慢查询只能等平台掐断；失败即 500，无 stale 兜底 |
| P1-5 | 无观测 | 无 `console.log`、无 `X-Cache`、无 `Server-Timing` | 改完无法验证命中率与真实行读 |
| P2-1 | `total` 被 `platform` 过滤 | `stats.ts:47-52` | 字段名与语义不符，易误用 |
| P2-2 | 徽章历史 join 后按 `sold_at` 排序无索引 | `history.ts:178-185` | 热点徽章可能大范围临时排序 |
| P2-3 | ingest 单批 2000 + 徽章 = 可能 >50 查询/调用 | `ingest.ts:39,123,222` | Free 计划天花板，极端批次会失败 |
| P2-4 | `summary` 一旦启用即全表聚合 | `stats.ts:78-98` | 第三轮市场页的隐患，需提前纳入缓存 |

---

## 6. 建议缓存策略表

| 接口 | 可缓存性 | 建议 TTL | 键要素 | 说明 |
|---|---|---|---|---|
| `/api/health` | 可（但**先改查询**） | 30 s + SWR 120 s | 固定（无参数） | 改造后应 ≤20 行读；缓存只防抖 |
| `/api/cards/{id}/history` | 可 | 60 s | `id, platform, window, bucket, page_size, cursor` | 逐页缓存；cursor 天然分片 |
| `/api/cards/{id}/stats`（含 `platform=both`） | 可 | 60 s | `id, platform(s), window, bucket` | 合并后 1 条 SQL |
| `/api/summary` | 可 | 300 s | `platform` | 第三轮启用前就要有 |
| `/api/history` | **不建议** | — | — | 14 个自由参数，键空间无界；仅当带 `card_id` 时可 60 s |
| `/api/badges/{id}/history` | 可 | 300 s | `badge_id, level, page_size, offset` | 排序成本高，最该缓存 |
| `/internal/*` | **禁止** | `no-store` | — | 写入路径，任何缓存都会破坏采集 |

补充规则：

- 只缓存 `status === 200 && body.ok === true`；4xx/5xx/`ok:false` 一律不写缓存，并显式 `Cache-Control: no-store`。
- 带 `Authorization` 头的请求直接跳过缓存。
- 缓存的是「内层响应（body + content-type）」，**CORS 头在命中之后再加**，避免按 Origin 碎片化。
- 空结果（0 行）也要缓存，但 TTL 减半（30 s），防止「刚成交却一直空」。

---

## 7. 缓存键设计

### 7.1 键的形态

```
https://cache.2kcardlab.top/v1<规范化路径>?<固定顺序的规范化参数>
```

为什么用假域名：`caches.default` 的键就是一个 `Request`，用独立 host 避免和页面 URL 空间混淆，也便于日后整体失效（换 `v1` → `v2` 即全清）。

### 7.2 规范化规则

| 规则 | 做法 |
|---|---|
| 路径 | 去掉尾斜杠；`/api/cards/2757210/stats` 保持原样（数字 id 不补零） |
| 参数白名单 | 每个接口显式列出允许进键的参数，其余全部丢弃 |
| 参数顺序 | 按字母序拼接，杜绝「同义不同序」 |
| 空值 | `""`、`null`、`undefined` 不进键 |
| 时间 | **必须归一**：`window=24h\|7d` 由服务端换算；若仍传 `date_from`，先 `floor(ts/300)*300` 再进键，且 SQL 用同一个桶值 |
| 数值 | `page_size` clamp 到 `[1,100]`；`offset` 取非负整数 |
| 游标 | 原样字符串（已含 `t` 前缀与分隔符），做一次 `encodeURIComponent` 保证安全 |

### 7.3 各接口的键要素

| 接口 | 必须包含 | 明确不包含 |
|---|---|---|
| `health` | 无 | `t`、`cb`、`Origin`、`UA` |
| `cards/{id}/history` | `id`、`platform`、`window`（或 `date_from` 桶）、`page_size`、`cursor` | `sort`（该接口不生效）、Audit 头 |
| `cards/{id}/stats` | `id`、`platform`（含 `both`）、`window`（或 `from` 桶）、`to` 桶 | — |
| `summary` | `platform` | — |
| `badges/{id}/history` | `badge_id`、`level`、`page_size`、`offset` | — |

### 7.4 穿透 / 击穿

- **穿透**：`/api/cards/{id}/*` 允许任意数字 id，攻击者可枚举出不存在的卡。建议：`id` 限制 `1 ≤ id ≤ 99_999_999`，空结果缓存 30 s；对外层再加一层频率限制（Cloudflare Rate Limiting 规则）。
- **击穿**：TTL 到期瞬间同键并发 → 多个请求同时回源。建议 TTL 加 ±15 s 抖动，并在命中「已过期但仍可读」的条目时先返回旧值、`ctx.waitUntil` 再刷新（SWR）。这需要给 `fetch` 增加第三个参数 `ctx: ExecutionContext`。

---

## 8. 方案 A / 方案 B 对比

### 8.1 先澄清一个前提

Cloudflare 上 **Worker 自己生成的响应默认不进 CDN 缓存**；要让边缘缓存生效，必须显式用 Cache API（`caches.default.put()`），或者在回源 `fetch()` 上加 `cf.cacheEverything`。
所以「只加 `Cache-Control` 头」并不等于「有缓存」——方案 B 的真实形态是 **Cache API + 标准 `Cache-Control` 语义**。这一点建议在实施后用一次实测确认（看是否出现 `cf-cache-status: HIT`）。

### 8.2 A：仅使用 Worker Cache API

| 维度 | 评价 |
|---|---|
| 实现 | `cache.match(key)` → 命中直接返回；未命中查 D1，`cache.put(key, res.clone())` |
| TTL | Worker 代码里自己算（存入时带 `cached_at` 字段，或在存储的响应上写 `Cache-Control: max-age=N` 让 Cache API 判新鲜度） |
| 优点 | 控制最精细：可以只缓存部分接口、按需跳过错误、逐接口不同 TTL、命中后可加 `X-Cache` 便于观测；不影响任何其他层 |
| 缺点 | 每个 colo 独立，冷区命中率低；键完全自己管；不改善浏览器端；代码量稍多（约 80~120 行） |
| 适合 | 本项目当前形态：热 key 少（health、每卡 stats/history）、流量集中在少数详情页、需要精确控制 |

### 8.3 B：Cache API + Cache-Control

| 维度 | 评价 |
|---|---|
| 实现 | 存缓存时写入 `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`，由 Cache API 按该语义判定新鲜度；错误响应写 `no-store` |
| 优点 | 语义标准化、可复用 Cloudflare 的 SWR 能力；将来若把同一接口给第三方或加 CDN，行为一致；代码更「声明式」 |
| 缺点 | `Vary: Origin`（`auth.ts:56`）会让缓存按来源碎片化，必须把 CORS 从缓存响应里剥离；给浏览器 `max-age` 会放大「成交历史不新」，用户手动刷新可能看到旧数据；调试更依赖响应头，而 Worker 响应在浏览器 DevTools 里看不到 `cf-cache-status` |
| 适合 | 多消费方、公共 API、希望统一缓存语义、且愿意在响应头层面做严格约定 |

### 8.4 结论

- **本项目的正确顺序是：先改 SQL（health、stats 合并），再上方案 A**。
- 方案 B 的 header 语义可以作为方案 A 的补充（在存储的响应上带 `s-maxage` 与 `swr`，让 Cache API 自己判新鲜度），但**不要给浏览器 `max-age`**，否则会削弱「刷新即最新」的体验目标。
- 如果只允许做一件事：改 `health`。它单独决定了额度是否够用。

---

## 9. 双平台 stats 合并方案（向后兼容）

### 9.1 接口设计

复用现有路径，新增一个取值：

```
GET /api/cards/{id}/stats?platform=both&window=24h
```

- `platform=both` 时返回两个平台的完整统计；
- `platform=pc|consoles`（现有用法）**返回结构与现在逐字节兼容**，旧前端不受影响；
- 新增可选 `window=24h|7d`（服务端换算 `from`），老参数 `from/to` 继续支持。

### 9.2 单条 SQL 完成全部聚合

```sql
SELECT platform,
       CASE WHEN badge_count = 0  THEN 'none'
            WHEN badge_count <= 2 THEN 'few'
            WHEN badge_count <= 5 THEN 'some'
            ELSE 'many' END                              AS bucket,
       COUNT(*)                                          AS sales,
       MIN(sold_price)                                   AS min_price,
       MAX(sold_price)                                   AS max_price,
       CAST(AVG(sold_price) AS INTEGER)                  AS avg_price,
       SUM(CASE WHEN badge_count > 0 THEN 1 ELSE 0 END)  AS with_badges,
       MAX(sold_at)                                      AS last_sold_at,
       SUM(CASE WHEN hof_count > 0 THEN 1 ELSE 0 END)    AS hof_sales,
       SUM(CASE WHEN hof_count > 0 THEN sold_price ELSE 0 END) AS hof_sum,
       SUM(CASE WHEN hof_count = 0 THEN 1 ELSE 0 END)    AS plain_sales,
       SUM(CASE WHEN hof_count = 0 THEN sold_price ELSE 0 END) AS plain_sum
  FROM auction_sales
 WHERE card_id = ? AND sold_at >= ? AND sold_at <= ?
 GROUP BY platform, bucket
```

行读：**1 次扫描**（≈ 全部命中行，79+14 = 93 行），再由 Worker 在内存里按平台汇总：

- `total` = 该平台所有 bucket 的 `sales` 之和、`MAX(last_sold_at)`
- `by_platform[platform]` = 该平台所有 bucket 的 COUNT/MIN/MAX/AVG 组合
- `by_badge_bucket` = 该平台的 bucket 行
- `hof_compare` = `hof_sum / hof_sales`、`plain_sum / plain_sales`

对比现状：**10 条 SQL → 1 条；行读 465 → 93**。

### 9.3 响应结构（兼容策略）

```json
{
  "ok": true, "card_id": 2757210, "window": "24h", "from": 1797918000,
  "both": {
    "consoles": { "total": {...}, "by_platform": [...], "by_badge_bucket": [...], "hof_compare": {...} },
    "pc":       { "total": {...}, "by_platform": [...], "by_badge_bucket": [...], "hof_compare": {...} }
  }
}
```

- 每个平台块 = **今天响应去掉 `ok`/`card_id` 后的原样结构**，前端 `<HistoryStats>` 无需改渲染逻辑。
- 上线顺序：**先 Worker（新参数）→ 再前端**。前端带兜底：若 `both` 不存在（旧 Worker），退回现在的两次请求。

### 9.4 前端改动

- `auction-history.tsx`：4 请求 → **3 请求**（history + statsBoth + health）；平台/时间窗切换仍重发，但少一条。
- `lib/history-api.ts`：新增 `fetchCardStatsBoth(cardId, { window }, signal)`，保留原 `fetchCardStats`。

---

## 10. 预计修改文件清单（下一阶段，非本轮）

| 文件 | 改动 | 风险 |
|---|---|---|
| `cloudflare/worker/src/index.ts` | `fetch(req, env, ctx)`；health 改查询；接入缓存中间件 | 中（入口） |
| `cloudflare/worker/src/cache.ts` | **新增**：键规范化、get/put、SWR、`X-Cache` | 低（纯新增） |
| `cloudflare/worker/src/stats.ts` | 单扫描聚合 + `platform=both` + `window` | 中（SQL 语义） |
| `cloudflare/worker/src/history.ts` | 新增 `window` 解析；其余不动 | 低 |
| `cloudflare/worker/src/auth.ts` | 新增缓存 TTL 常量（可选） | 低 |
| `cloudflare/migrations/0002_*.sql` | **仅在选「索引方案」时**：`idx_sales_created`（或计数表） | 中（需迁移审批） |
| `site/lib/history-api.ts` | 新增 `fetchCardStatsBoth`、`window` 参数 | 低 |
| `site/components/auction-history.tsx` | 4 → 3 请求，保留 AbortController | 低 |
| `site/components/player/history-stats.tsx` | 消费新结构（可保留旧分支） | 低 |

明确**不在**本专项：510 MB 静态产物、`/card` 与 `/player` 双路由合并、186 KB 共享 JS chunk（`cards_index.json` 内联）。后者是「刷新快」的第二大项，单独排期。

---

## 11. 风险清单

| # | 风险 | 触发条件 | 缓解 |
|---|---|---|---|
| R1 | 缓存了错误响应，全站 30~60 s 假故障 | 把 500 也 `put` | 只缓存 `200 && ok:true`，错误显式 `no-store` |
| R2 | 缓存永不命中 | 继续传 `date_from=now-86400` | 一律走 `window`，或服务端把 `date_from` 归一到 300 s 桶 |
| R3 | CORS 碎片化 | 缓存响应内含 `Access-Control-Allow-Origin` / `Vary` | 缓存内层，命中后 clone 再加头 |
| R4 | 击穿 | TTL 到期 + 并发 | TTL 抖动 + SWR（需 `ctx.waitUntil`） |
| R5 | 穿透 | 枚举不存在 card_id | id 范围校验 + 空结果短 TTL + 边缘限流 |
| R6 | 「同步时间」被缓存拖旧 | health TTL 30 s | UI 已有「同步于 HH:mm」绝对时间，且文案不承诺秒级 |
| R7 | 新旧前端/Worker 错配 | 前端先上线 `platform=both` | 严格「Worker 先行 + 前端兜底」 |
| R8 | 采集与查询互相影响 | ingest 大批量写入 | 缓存吸收读；ingest 保持 ≤2000/批，关注 50 查询/调用上限 |
| R9 | `total` 语义歧义 | 未来有人把它当「全平台总数」 | 在响应里补 `platform` 字段（已存在）并在文档标注 |
| R10 | 徽章历史慢查询 | 热门徽章 + 深翻页 | 缓存 300 s；必要时改 keyset |
| R11 | 免费额度天花板 | 105k 行增长到 300k+ | 本次改造后单页 ≈116 行，额度压力解除；仍需每日看板 |
| R12 | 数据库容量 | `auction_sales` 持续增长（免费 500 MB） | 粗估 105k ≈ 26 MB 量级，约 1 年内可能触顶，需实测后定保留策略（本轮不动） |

---

## 12. 分阶段实施与回滚

| 阶段 | 内容 | 验收标准 | 回滚 |
|---|---|---|---|
| **S1** | `health` 改造：去掉 `COUNT(*)`（或改为可选 `?full=1`），`last_sync` 改用 `idx_sales_created` 索引或 `collector_state.last_success_at` | health 行读 ≤ 20；P50 ≤ 100 ms；`last_sync` 与入库时间一致 | `wrangler rollback` 到上一版本 |
| **S2** | `stats` 单扫描聚合 + `platform=both`（Worker 先行） | 旧参数三组（consoles/pc/7d）返回值与改造前逐字段一致；`both` 两端数字正确 | 版本回滚（前端未动，无感） |
| **S3** | `cache.ts`：只对 `health` / `cards/{id}/stats` / `cards/{id}/history` 开启；`window` 参数落地 | `X-Cache: HIT` 可观测；单页行读 ≤ 150；切换平台/时间窗数据正确 | 环境变量 `CACHE=off` 一键关闭 |
| **S4** | 前端 4 → 3 请求 | 页面表现不变；`platform=both` 失败时自动降级两次请求 | 前端单 commit revert |
| **S5** | 观测：结构化日志（path、耗时、行读估算、cache 状态）+ `Server-Timing` | 能看到每日行读趋势 | 无副作用，可长期保留 |

回滚原则：Worker 每次改动都保留可回滚版本（`wrangler versions` / `rollback`），前端改动独立 commit，**不把 Worker 与前端绑在同一次发布**。

---

## 13. 待确认（需要你定的三件事）

1. `health.last_sync` 的口径：用「入库时间」（`MAX(created_at)`，需加索引）还是「采集器最近成功时间」（`collector_state.last_success_at`，无需迁移但语义略偏）？
2. 缓存新鲜度上限：详情页成交与统计接受 **60 s** 延迟吗？（当前 UI 显示绝对同步时间，冲突不大）
3. 是否接受为此新增一条索引迁移（`0002`）；若不想动 schema，就全部走「计数/状态表 + 缓存」方案。
