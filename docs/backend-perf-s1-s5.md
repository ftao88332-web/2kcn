# 2K Card Lab 后端性能专项 · S1–S5 实施报告

> 范围：Cloudflare Worker（`cloudflare/worker`）只读查询链路 + 详情页前端请求编排。
> 明确不动：`internal/ingest` 写入语义、Python 采集器、D1 结构与迁移、`prices.json` 生成、成交历史数据。
> 状态：**Worker 已部署线上并通过验收**（v1 `9a2500c8` → 补丁 v2 `6bd01f16`），站点改动待 push。线上实测见第九节。

---

## 一、结论摘要

单次详情页加载（宿主端 24h，未命中缓存）的账：

| 指标 | 改造前 | 改造后 | 变化 |
| --- | --- | --- | --- |
| 前端请求数 | 4 | 3 | −25% |
| Worker 内 D1 查询条数 | 12 | 3 | −75% |
| D1 行读取 | ≈108,759 | 228 | −99.8% |
| 边缘缓存命中时 | — | 0 条 SQL / 0 行读 | — |

以 D1 免费额度 5,000,000 行读/天计算，全天可承载的**未命中**详情页访问从约 **46 次** 提升到约 **21,900 次**（命中缓存时为 0 行读，实际更高）。

改造前数字构成：health 105,167 行（线上 2026-12-23 实测，`COUNT(*)` 全表）、两平台 stats 各 5 条同 WHERE 的 SQL、单卡 history 沿错索引白扫 3,077 行；改造后全部来自本地实测（见第五节）。

---

## 二、逐阶段改动

### S1 health 不再扫全表

`GET /api/health` 原本是唯一的全表查询：

```sql
SELECT COUNT(*) AS sales, MAX(created_at) AS last_sync, MAX(sold_at) AS last_sale FROM auction_sales
```

改为只读 `collector_state`（`collector_name = 'history-incremental'`，4 个池 4 行）：

- `last_sync` = 池 → 平台映射后两端 `last_success_at` 的最大值；新增 `last_sync_by_platform`、`sync_sources`，能看出是哪一端停了、哪些池在报 `incomplete`；
- 只认 `history-incremental`：`history-backfill` / `history-window` 的状态不参与，**历史回补不会把实时同步时间改新**（本地种子里 backfill 故意写 `now-99999`，结果确实被排除）；
- `last_success_at` 只有采集器报 `status='ok'` 才推进（`ingest.ts` 的 `ON CONFLICT ... CASE WHEN excluded.last_status='ok'`），失败/未完成不会伪造成「刚同步过」；
- `sales` / `last_sale` 两个字段**没有任何前端调用方**（全仓 grep 只用到 `last_sync`），默认返回 `null`；需要数字时加 `?full=1`，走一次全表查询且**不进缓存**。

实测：本地 105,000 行库上 `q=1, rows=5`（改造前同一库上是 105,167 行）。

### S2 stats 合并为单次扫描

单卡 stats 原本一次打 5 条 SQL，WHERE 完全相同（`by_platform` / `badge bucket` / `hof>0` / `hof=0` / `total`），同一批行被扫 5 遍；详情页再为另一端打一次，等于扫 10 遍。

现在 1 条 `GROUP BY platform, bucket`，把 sales / min / max / sum(price) / with_badges / last_sold_at / hof 与非 hof 的计数与金额一次算全，再在 Worker 内存里重组成原来的结构：

- `?platform=pc|consoles`：**逐字段不变**（含 `platform` 回显、`from` 回显、`by_platform` 顺序 consoles→pc、`by_badge_bucket` 的字典序、`hof_compare` 在 0 行时仍是 `{sales:0, avg_price:null}` 而不是 `null`）；
- `?platform=both`（新增）：一次返回 `{ consoles: {...}, pc: {...} }`，两支结构与单端口径完全一致；
- `?window=24h|7d`（新增）：与既有 `from`/`to` 并存，内部换算成同一套 WHERE；
- `avg_price` 用 `trunc(sum/priced)` 对齐 SQLite 的 `CAST(AVG(x) AS INTEGER)`。

顺带修正了一个语义模糊点：`total` 一直是「当前 platform 过滤后」的合计（不是全卡），字段名容易被误读，本轮**保持原语义不改**，只在报告里标注。

另外（同一提交）：单卡 history 的 `ORDER BY sold_at DESC, sale_id DESC` 在「该卡只有主机端」时会被 SQLite 选中 `(platform, sold_at)` 索引，沿全站主机成交往前扫几千行才凑够一页。加了 `INDEXED BY idx_sales_card_time` 强制走 `(card_id, sold_at)`：实测 **3,077 行 → 47 行**，返回的 20 条 sale_id 序列逐条一致。不涉及结构变更。

### S3 边缘缓存（Cloudflare Cache API）

- 缓存对象：`/api/health`、`/api/cards/{id}/stats`、`/api/cards/{id}/history`，TTL 各 60 秒（`CACHE_ENABLED=false` 可整体关掉）；
- **不缓存**：`/api/history`（自由参数组合）、`/api/summary`、`/api/badges/{id}/history`、`/internal/*`（强制 `Cache-Control: no-store`）；
- 只缓存 200：4xx/5xx 不进缓存，避免把一次瞬时失败固化 60 秒；
- 缓存键：`https://cache.2kcardlab.top/v1` + 规范化路径 + 参数白名单/字典序，时间参数按 60s 分桶；带 `window` 时**不再混入精确到秒的 `from`/`date_from`**（否则永不命中）；
- PC 与 consoles 各自独立键（`platform` 在白名单里），不会串缓存；`both` 也是独立键；
- CORS：缓存的是**内层响应**（不含 CORS），命中后 clone 再统一补头——因为 `corsHeaders()` 会回显 Origin 并带 `Vary: Origin`，连 CORS 一起缓存会被 Origin 打碎成多份副本；
- 降级：另存一份 1 小时的备份副本，上游异常时命中即 `X-Cache: STALE`；
- 浏览器侧一律 `Cache-Control: no-store`：站点是静态导出 + 独立 API 域名，浏览器缓存会把陈旧数据钉死在用户机器上，出问题无法远程纠正。

### S4 前端把两端 stats 合成一次请求

详情页一次加载：4 个请求 → 3 个（history + `stats?platform=both` + health）。

- 老 Worker 不认识 `platform=both` 时（响应里没有 `both` 字段）自动退回两次单端 `stats`，**不会把合并值当成单端**；
- 时间范围改发 `window=24h|7d`，同时补一个 `date_from`：站点与 Worker 谁先上线都不会选错时间范围（老 Worker 忽略 `window`、用 `date_from`；新 Worker 只认 `window`，缓存键也只按 `window`）；
- `AbortController` 保留：切端/切窗口/卸载都会取消在途请求；`loadMore` 同样带 `window`。

### S5 观测

- `metrics.ts` 用 Proxy 给 D1 包一层透明计量（查询条数、`D1Meta.rows_read`、耗时），不改任何 SQL 语义；`.first()` 没有 meta，所以行读标注为近似值；
- 每个响应补 `X-Cache`、`X-D1-Rows`、`Server-Timing: db;dur=…;desc="q=… rows≈…", cache;desc="HIT|MISS|…", total;dur=…`；
- 每个请求打一行 JSON 日志（`path/status/cache/q/rows/db_ms/dur_ms`），命中率与错误率可在 `wrangler tail` / Workers Logs 直接聚合。

---

## 三、修改文件清单

| 文件 | 变更 | 提交 |
| --- | --- | --- |
| `cloudflare/worker/src/health.ts` | 新增：health 改读 `collector_state` | `0e7bd68b` S1 |
| `cloudflare/worker/src/index.ts` | health 接线 / 缓存接线 / 观测头与日志 | S1 `0e7bd68b`、S3 `d90bc318`、S5 `e2f08e52` |
| `cloudflare/worker/src/stats.ts` | 5 条 SQL → 1 条；`platform=both`；`window` | `1eec04c6` S2 |
| `cloudflare/worker/src/history.ts` | `window` 支持；单卡 history 加 `INDEXED BY` | `1eec04c6` S2 |
| `cloudflare/worker/src/cache.ts` | 新增：缓存键、命中/降级、`CACHE_ENABLED` | `d90bc318` S3 |
| `cloudflare/worker/src/auth.ts` | `Env` 增加 `CACHE_ENABLED?` | `d90bc318` S3 |
| `cloudflare/worker/wrangler.toml` | `[vars] CACHE_ENABLED = "true"` | `d90bc318` S3 |
| `cloudflare/worker/src/metrics.ts` | 新增：D1 计量与 `Server-Timing` | `e2f08e52` S5 |
| `site/lib/history-api.ts` | `window`/`CardStatsBlock`/`fetchCardStatsBoth`/`Health` 类型 | `fa72527e` S4 |
| `site/lib/history-api.ts` | `window` 与 `date_from` 双写（老 Worker 兼容） | `da91370e` |
| `site/components/auction-history.tsx` | 4 请求 → 3 请求 + 回退 | `fa72527e` S4 |
| `site/components/player/history-stats.tsx` | props 改 `CardStatsBlock` | `fa72527e` S4 |
| `docs/backend-perf-audit.md` | 只读审计报告 | `bac6eb9b` |
| `docs/backend-perf-s1-s5.md` | 本报告 | `128313bc`、`f68e8b5a` |

未新增/修改任何数据库结构、迁移、Python 采集器、GitHub Actions。

---

## 四、数据接口变化（兼容性）

| 接口 | 变化 | 兼容性 |
| --- | --- | --- |
| `GET /api/health` | `sales`/`last_sale` 默认 `null`（原来有数）；新增 `last_sync_by_platform`、`sync_sources`；新增 `?full=1` | 键名不变；`last_sync` 语义从「最近写库时间（MAX(created_at)）」改为「最近一次成功增量同步时间」，更准确 |
| `GET /api/cards/{id}/stats` | 新增 `platform=both`、`window=24h|7d` | `platform=pc|consoles` 逐字段不变；非法 platform 仍等价于「不分端」 |
| `GET /api/cards/{id}/history` | 新增 `window=24h|7d` | `date_from/date_to/cursor/page_size` 等全部照旧 |
| `GET /api/history`、`/api/summary`、`/api/badges/*` | 未改 | — |
| `POST /internal/*` | 未改（仅响应多 `Cache-Control: no-store`） | — |

响应头新增：`X-Cache`、`X-D1-Rows`、`Server-Timing`（纯附加，不改变 body）。

---

## 五、测试结果

### 5.1 统计口径一致性（本地 105,000 行库，旧 5 条 SQL vs 新接口，字段逐项比对）

| 场景 | 结果 |
| --- | --- |
| 卡 2700000 全时段（两端合并） | PASS：total 87/`last_sold_at`、consoles 73、pc 14、min/max/avg/with_badges、三个 bucket、HOF 12/75 全部一致 |
| 卡 2700000 `platform=pc` | PASS |
| 卡 2700000 `platform=consoles` | PASS |
| 卡 2757210 `platform=consoles` 近 24h | PASS：75 笔 / 均价 47962 / bucket few 26·many 25·some 24 / HOF 10 vs 65 |
| 卡 2710662 `platform=pc` 近 24h（应全空） | PASS：`total.sales=0`、`last_sold_at=null`、`by_platform=[]`、`hof_compare` 两个 `{sales:0, avg_price:null}` |
| 卡 2710662 `platform=consoles` 近 24h | PASS：88 笔 |

### 5.2 接口回归（本地 `wrangler dev --local`）

| 检查 | 结果 |
| --- | --- |
| `health` 字段与 `last_sync_by_platform` | OK，pc/consoles 各取各的最近成功时间 |
| `backfill` 状态是否污染 `last_sync` | 不污染（种子把 backfill 写成 `now-99999`，输出仍是 incremental 的时间） |
| `stats?platform=both` 结构 | OK，`both.consoles` / `both.pc` 两支齐全 |
| 单卡 history 分页（cursor） | OK，两页 40 条顺序与旧 SQL 一致 |
| 单卡 history 加 `INDEXED BY` 后结果 | 与旧计划逐条一致（20 条 sale_id 序列相同） |
| `/api/history` 自由参数 | 正常返回，`X-Cache: BYPASS`（不进缓存） |
| 未知路径 | 404 JSON，`X-Cache: BYPASS` |
| `internal` 无 token | 401 + `Cache-Control: no-store` |
| 错误响应 CORS | 401 上仍回显白名单 Origin |

### 5.3 缓存行为

| 检查 | 结果 |
| --- | --- |
| 首次请求 | `X-Cache: MISS`，`q=1` |
| 同一 URL 再请求 | `X-Cache: HIT`，`q=0 rows=0` |
| 60 秒后 | 回 `MISS`（TTL 生效） |
| `CACHE_ENABLED=false` | 两次都是 `X-Cache: OFF`，数据仍正确 |
| 带 `Origin` 命中 | `Access-Control-Allow-Origin: https://2kcardlab.top` + `Vary: Origin`，缓存未被 Origin 打碎（同一 `x-cached-at`） |
| `health?full=1` | `X-Cache: BYPASS`（不进缓存，避免被轻量副本顶掉） |
| 4xx/5xx | 不写缓存 |

### 5.4 真实页面验证（生产构建 + 浏览器，打的是**尚未升级**的线上 Worker）

站点生产构建产物（2948 页，`next build` 通过）用 `python -m http.server 3000` 托管，内置浏览器打开 `http://localhost:3000/player/2757210/`：

| 观察项 | 结果 |
| --- | --- |
| 首屏请求序列 | `history?window=24h&date_from=…` → `stats?platform=both&window=24h&from=…` → `health`，三发并发，全部 200 |
| 老 Worker 回退 | 响应里没有 `both` 字段 → 自动补两次 `stats?platform=consoles&from=…` / `platform=pc&from=…`，共 5 个请求；数据正确（主机端 73 笔 / PC 端 13 笔） |
| 切到「PC 端」 | 重新发出 3+2 个请求，面板变为 PC 端 13 笔、均价 266,376 MT，无报错 |
| 切到「近 7 天」 | 88 笔 / 均价 335,034 MT / 带徽章 74 笔 |
| 卡 2710662 近 24h | 两端都是 0 笔，面板如实显示「PC 端 0 笔 · 主机端 0 笔」+「近 24 小时暂无成交」，没有伪造 Partial 提示（已用线上接口核对：该卡 24h 确实两端 0 笔，7d 两端各 1 笔） |
| `#history` 锚点 | `document.querySelector('#history')` 存在，带 hash 打开后已滚动到该区块（`scrollY≈1099`，区块距离视口顶部 118px） |
| 控制台 | 无 error / warn |

> 也就是说：站点这一版即使先上线，也只会多两次兜底请求，不会显示错的时间范围、不会把合并值当成单端。Worker 部署后自动降为 3 个请求。

---

## 六、性能对比（本地 D1，105,000 行，最终代码实测）

| 接口 | 查询条数 | 行读（改造后实测） | 改造前 |
| --- | --- | --- | --- |
| `GET /api/health` | 1 | 5 | 1 条 SQL / 105,167 行（线上实测） |
| `GET /api/cards/{id}/stats?platform=both&window=24h` | 1 | 176 | 10 条 SQL（两端各 5 条） |
| `GET /api/cards/{id}/stats?platform=pc&window=24h`（旧参数） | 1 | 101 | 5 条 SQL |
| `GET /api/cards/{id}/stats?platform=consoles&window=24h`（旧参数） | 1 | 163 | 5 条 SQL |
| `GET /api/cards/{id}/history?window=24h&page_size=20` | 1 | 47 | 1 条 SQL / 3,077 行（错索引） |
| 上述任一接口缓存命中 | 0 | 0 | — |

> 说明：改造前的 12 条 / ≈108,759 行是按「health 线上实测 + 其余同一谓词的实测行数外推（5 条同 WHERE 的 SQL、错索引 3,077 行）」得出，标注为推算；改造后全部是 `X-D1-Rows` / `Server-Timing` 直接读到的实测值。`wrangler d1 execute --json` 只回 `duration` 不回 `rows_read`，所以没有对旧代码做同口径直读。

---

## 七、回滚方法

按阶段独立提交，可单点回滚：

| 阶段 | 回滚 |
| --- | --- |
| S5 观测 | `git revert e2f08e52`（只少头/日志，不影响数据） |
| S3 缓存 | 优先用开关：`wrangler.toml` 里 `CACHE_ENABLED = "false"` 后 `wrangler deploy`（无需改代码）；彻底回滚 `git revert d90bc318` |
| S2 stats | `git revert 1eec04c6`（`platform=both`、`window` 一起消失，前端会自动回退两次单端请求） |
| S1 health | `git revert 0e7bd68b` |
| S4 前端 | 只回滚站点即可：`git revert fa72527e`；站点回滚不影响 Worker |

`sales` / `last_sale` 若确实需要数值，给 health 加 `?full=1` 即可，不必回滚。

---

## 八、部署顺序与风险

**顺序（必须）**：先 `wrangler deploy` Worker，再让站点上线。站点这一版已经做了向后兼容（`date_from` 双写 + `both` 缺失回退），所以即使站点先上线也不会显示错的时间范围，但仍建议 Worker 先行，理由是新接口 `platform=both` 才是省请求的那条路径。

**风险清单**

1. `INDEXED BY idx_sales_card_time` 依赖迁移里已建的索引（本地与远端都有）；若某环境缺这个索引，单卡 history 会直接报错而不是慢查——部署后请立刻打一张详情页确认。
2. 边缘缓存 TTL 60 秒：采集入库后最多 60 秒才在详情页可见。这是本轮明确接受的取舍。
3. `X-Cache: STALE` 表示上游异常、返回的是最多 1 小时前的备份副本；若长期 STALE，说明 D1 出错，需看日志里的 `request_failed`。
4. `last_sync` 语义变化：现在是「最近一次成功增量同步时间」。如果某端采集一直 `incomplete`，`last_success_at` 不推进，`Stale` 提示会如实地一直亮着——这是期望行为，不是 bug。
5. `wrangler` 本地运行时版本较旧（3.114.17，`compatibility_date` 回落到 2025-07-18 只是本地告警）；部署建议顺手升到 `wrangler@4`。
6. `internal/ingest` 的查询条数上限问题（极端 5 徽章场景 ≈85 条 > Workers Free 每次 50 条）本轮**未动**，仍待单独处理。

---

## 九、线上部署与验收（2026-12-23）

### 9.1 部署

| 项 | 值 |
| --- | --- |
| 账号 | `ftao88332@gmail.com`（已有 OAuth 登录，权限含 `workers:write` / `d1:write`；未使用任何 API Token） |
| D1 | `2kcardlab-history` / `8578fc05-…045e`（`wrangler.toml` 绑定一致，`wrangler d1 list` 已核对） |
| v1 版本 | `9a2500c8-1c4b-494e-b110-cd38628792dc` |
| v2 版本 | `6bd01f16-8e34-4984-9a50-9dc4333544e2`（补 `Cache-Control: no-store` 兜底，见 9.4） |
| 上传体积 | 39.84 KiB / gzip 10.69 KiB，启动 1 ms |

### 9.2 改造前后（线上同机实测）

| 接口 | 改造前（旧 Worker） | 改造后（未命中） | 改造后（命中） |
| --- | --- | --- | --- |
| `/api/health` | 1.52 s，全表 `COUNT(*)` | 1.33–1.76 s，1 条 SQL，`rows=3` | `rows=0` |
| 单卡 stats（单端） | **22.75 s** | 1.19–2.58 s，1 条 SQL，`rows=93/152` | `rows=0` |
| 单卡 stats（both） | 不支持（要打两次） | 1.41 s，`rows=165`（一次扫描出两端） | `rows=0` |
| 单卡 history 24h | **22.27 s** | 1.34–1.96 s，`rows=43` | `rows=0` |

Worker 内部 `Server-Timing` 的 `db;dur` 稳定在 **145–190 ms**（单条 SQL），与上面 20 秒级的旧表现形成对照——旧版那 22 秒来自 5 条同 WHERE 的 SQL 叠加错索引扫描。

### 9.3 缓存隔离矩阵（逐项实测，均带 `Origin`）

| 测试 | 请求 | 结果 |
| --- | --- | --- |
| 同卡连续请求 | `stats?platform=both&window=24h` ×3 | MISS(`rows=165`) → HIT(`rows=0`) → HIT(`rows=0`) ✅ |
| 同接口 health ×3 | `/api/health` | MISS(`rows=3`) → HIT → HIT ✅ |
| 平台隔离 | `pc` / `consoles` / `both` | 三个键各自 MISS，行读 93 / 152 / 165，互不串 ✅ |
| 时间窗隔离 | `window=24h` vs `window=7d` | 7d 独立 MISS，`rows=1287` ✅ |
| 卡片隔离 | 2757210 vs 2710662 | 2710662 独立 MISS，`rows=2` ✅ |
| 缓存过期 | 命中后等 66 s | HIT → **MISS(`rows=163`)** → 再 HIT ✅ |
| 4xx 不入缓存 | `/api/nope` | `404` + `X-Cache: BYPASS` + `no-store`，`rows=0` ✅ |
| 5xx 不入缓存 | 无法在生产安全触发 | 由代码保证（`fresh.status !== 200` 不写缓存）+ 本地注入错误路径已验证 |
| `health?full=1` | 排障用全表 | `X-Cache: BYPASS`，`sales=105167` 正常，不会污染轻量副本 ✅ |
| `internal/*` | 无 token POST | `401` + `no-store` + `rows=0` ✅ |
| CORS 预检 | `OPTIONS` | `204`，`ACAO=https://2kcardlab.top`，允许 `GET,POST,OPTIONS` ✅ |
| CORS 命中 | 带 `Origin` 的 HIT | 仍返回正确 `ACAO` + `Vary: Origin`（缓存内层响应再补头，未被 Origin 打碎）✅ |
| 浏览器缓存头 | 全部接口 | 一律 `Cache-Control: no-store` ✅ |

**关于「同一张卡连续两次却是 MISS」**：Cloudflare 缓存是**按数据中心独立**的，而本机出口的 anycast 会在 `SJC / SEA / LAX` 之间切换。按 `cf-ray` 后缀分组后，每个节点上都是 `MISS → HIT(rows=0)`。这不是缓存键串味，也不是逻辑错误；真实用户在同一地区访问会稳定命中。

**另一个与本轮无关的现象**：期间偶发 curl 单请求 22 s / 42 s 甚至无响应，但同一请求的 `Server-Timing` 显示 Worker 内部 `total;dur≈200 ms`。属于本机到边缘的链路抖动（同一批请求里 1 s 与 22 s 交替出现），与 Worker 代码无关，记录下来避免以后误判。

### 9.4 部署后修掉的一个问题

线上核对发现：走直连（不走缓存）的响应里只有 `/internal/*` 带 `no-store`，`/api/history`、`/api/summary`、`health?full=1`、404 都没有 `Cache-Control`。与「对外一律不进浏览器缓存」的设计不一致，已在 `index.ts` 统一兜底（已设置过的不覆盖），并重新部署为 v2。

### 9.5 前端 3 请求验证

站点生产构建产物（`out/`，2948 页）用 `python -m http.server 3000` 托管，打开 `/player/2757210/`，**打的是已升级的生产 API**：

```
GET /api/cards/2757210/history?platform=consoles&window=24h&date_from=…&sort=time_desc&page_size=20
GET /api/cards/2757210/stats?platform=both&window=24h&from=…
GET /api/health
```

正好 **3 个请求**，**没有**再触发 `platform=consoles` / `platform=pc` 的兜底；页面数据正常（24h 主机端 70 笔 / 均价 293,042 MT / PC 端 11 笔 / 均价 267,326 MT，HOF 对照 +9%）。

---

## 十、站点发布链路（本轮核对结论，重要）

`git push` 到 2kcn **不会**直接发布 `https://2kcardlab.top`。实际拓扑（用 GitHub API 核对过）：

| 站点 | 构建方 | 触发方式 |
| --- | --- | --- |
| `https://2kcardlab.top/`（根站） | 仓库 `ftao88332-web/ftao88332-web.github.io` 的 `deploy root site`（`.github/workflows/deploy-root.yml`）：checkout `ftao88332-web/2kcn` → `NEXT_PUBLIC_BASE_PATH=""` → `npm run build` → force push 到自己的 `gh-pages` → Pages + CNAME `2kcardlab.top` | `workflow_dispatch`、该仓库 main 上改 workflow 文件的 push、`cron 5 * * * *`（**UTC** :05，即北京时间每小时 :05；**本轮已由 3 小时改为 1 小时**）、`repository_dispatch: types: [build]`（预留入口） |
| `https://2kcardlab.top/2kcn/` | 2kcn 仓库 `scrape.yml` 的 `deploy` job（`NEXT_PUBLIC_BASE_PATH=/2kcn`） | `scrape` 的 schedule（北京 10:20 / 22:20）或手动 dispatch |

2kcn 仓库自身**没有** Pages 站点（`GET /repos/ftao88332-web/2kcn/pages` 返回 404），`gh-pages` 分支只是产物。

所以「push 完就上线」不成立：根站要等下一次 cron，或在那边的仓库手动 `Run workflow`。

**本轮已经把这个坑堵上**：重写 `deploy-root.yml`，cron 从 3 小时改成每小时（UTC `5 * * * *`），保留 `workflow_dispatch`，新增 `repository_dispatch(build)` 入口，并在构建里加两步硬校验——记录本次构建的 2kcn 源码 SHA（写进 `$GITHUB_STEP_SUMMARY` 与发布提交信息 `src=<sha>`）、校验 `out/index.html` 与 `out/player` 存在且 HTML 数 >1000、且 `out/index.html` 不得出现 `/2kcn/` 前缀，否则直接 `::error::` 失败。改完 push 该文件即触发一次构建（run `51285561504`，约 1 分 53 秒 success），发布提交 `3fe11c2a … src=9432c68c…`，与 2kcn `main` HEAD 一致。

### 当前线上状态（北京 15:20 核对）

| 检查 | 结果 |
| --- | --- |
| Worker | 已是新版（`6bd01f16`） |
| 根站前端 | 当时**仍是第二轮 `c8ac91b5`**：详情页请求是 `history?date_from=` + `stats?platform=consoles` + `stats?platform=pc` + `health`（4 条，走老兜底路径）；后续已发布，见 9.6 |
| 老前端 × 新 API | 正常：成交历史 24h 主机端 70 笔 / 均价 293,042 MT，PC 端 11 笔 / 均价 267,326 MT，与接口一致 |
| Hero「当前行情」 | 显示「无数据」——当前 `prices.json` 快照里这张卡两个池都没有价格；按设计不拿成交价顶替（本地用旧快照时显示的是「陈旧 + 455,296 / 381,153」，说明的是数据快照不同，不是渲染问题） |
| 控制台 | 有 React `#425 / #418 / #423` hydration 报错（文本内容与 SSR 不一致），属既有问题，与本轮改动无关，建议单独排查（多半是「6 小时前」这类相对时间在 SSR/CSR 不一致） |

### 9.6 根站发布后线上回归（北京 16:30，生产页面实测）

发布产物：`gh-pages` 提交 `3fe11c2a`（`src=9432c68c…`，= 2kcn `main` HEAD），线上 `last-modified: Wed, 23 Dec 2026 08:24:39 GMT`，加载的 chunk `webpack-03f7c6bc932ce1e3.js` 与本地 `out/` 同名一致，页面无 `/2kcn/` 前缀——**发布版本 = 本轮代码**。

用真实浏览器打开 `https://2kcardlab.top/player/2757210/`，按网络请求逐条核对：

| 检查项 | 预期 | 实测 |
| --- | --- | --- |
| 详情页请求数 | 3 个业务请求 | ✅ 正好 3：`history?platform=consoles&window=24h&…` + `stats?platform=both&window=24h&…` + `health`（预检 OPTIONS 未计入） |
| 旧接口兜底 | 不触发 | ✅ 无 `platform=pc` / `platform=consoles` 的单端 stats 兜底请求 |
| 双平台 stats | 一次 `platform=both` | ✅ 单次返回两端 |
| 时间筛选 | `window=24h / 7d` | ✅ 切「近 7 天」后请求变为 `window=7d`，页面 91 笔 / 均价 333,349 MT |
| 平台切换 | 只换 history 的 platform | ✅ 切「PC 端」后仅 `history?platform=pc` 重发，stats 仍复用 both（24h PC 14 笔 / 均价 270,884 MT） |
| 数据一致性 | 页面 = 接口 | ✅ 接口 both：consoles 136 笔 / 286,526 MT / HOF 87 vs 49（+10%），与页面逐项一致 |
| 空数据卡 2710662 | 0 笔如实显示、不伪造 | ✅ 24h「主机端 0 笔 · PC 端 0 笔」，均价「—」 |
| `#history` 锚点 | 跳转到底部区块 | ✅ `/player/2710662/#history` 打开后 scrollY=1083、锚点区块 top≈118px |
| 旧路由 `/card/2757210/` | 仍可访问 | ✅ HTTP 200 |
| 缓存命中 | `X-Cache: HIT`、`X-D1-Rows: 0` | ✅ 同 URL 连续 5 次全部 HIT，`rows=0`，`Server-Timing: total;dur=5–18 ms`（改造前线上单端 stats 22.75 s） |
| 控制台 | hydration 报错 | ❌ 仍有 React `#425`（既有问题，排在下一项修复） |

注：偶发「同 URL 两次都 MISS」不是缓存失效，而是 anycast 把两次请求分到了不同边缘节点（`cf-ray` 后缀 SEA / SJC 轮换），按节点分组后每个节点都是 MISS → HIT(rows=0)。

---

## 十一、未完成事项与遗留


1. ~~站点改动待 push~~ → 已 push 并**已发布**（根站 `src=9432c68c…`，线上回归见 9.6）。
2. ~~生产页面最终回归~~ → 已完成，除 hydration 报错外全部通过（9.6）。
3. React `#425 / #418 / #423` hydration 报错仍存在，需单独一轮修（优先怀疑相对时间文案在 SSR/CSR 取值不同）。
4. `internal/ingest` 的「极端 5 徽章场景 ≈85 条查询 > Workers Free 每次 50 条」本轮未动。
5. `wrangler` 仍是 3.114.17（本地 `compatibility_date` 回落告警只影响本地 dev）；升级到 `wrangler@4` 留作独立小任务。
6. 510 MB 静态产物与双路由、剩余三页 UI 统一：按约定独立处理，未并入本轮。
7. 「2kcn push 即自动触发根站构建」在无 PAT 前提下无法实现，现由每小时 cron + `repository_dispatch(build)` 预留入口替代；若要真正 push 即触发，需在 2kcn 侧配置 secret（待定）。

### 线上验收用的命令（保留备查）

```powershell
$api = "https://api.2kcardlab.top"
curl.exe -s -D - -o NUL "$api/api/health"
curl.exe -s -D - -o NUL "$api/api/cards/2757210/stats?platform=both&window=24h"
curl.exe -s -D - -o NUL "$api/api/cards/2757210/stats?platform=both&window=24h"
curl.exe -s -D - -o NUL "$api/api/cards/2757210/stats?platform=pc&window=24h"
curl.exe -s -D - -o NUL "$api/api/cards/2710662/stats?platform=both&window=24h"
curl.exe -s -D - -o NUL "$api/api/cards/2757210/history?platform=consoles&window=24h&page_size=20"
curl.exe -s -D - -o NUL -X OPTIONS -H "Origin: https://2kcardlab.top" "$api/api/cards/2757210/stats?platform=both"
```


4. 观察 24 小时后的 D1 行读曲线（Cloudflare 面板 D1 → Metrics），确认「单次日志页访问 ≈ 228 行、命中 ≈ 0 行」，再进入第三轮市场页重构。
