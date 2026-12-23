# 2K Card Lab 后端性能专项 · S1–S5 实施报告

> 范围：Cloudflare Worker（`cloudflare/worker`）只读查询链路 + 详情页前端请求编排。
> 明确不动：`internal/ingest` 写入语义、Python 采集器、D1 结构与迁移、`prices.json` 生成、成交历史数据。
> 本轮**未部署**（本机没有 Cloudflare 凭据，见文末「未完成事项」），所有数字来自本地 `wrangler dev --local` + 本地 D1（105,000 行合成数据）+ 线上改造前实测基线。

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

## 九、未完成事项

1. **未部署、未做线上验收**：本机没有 Cloudflare 凭据（无 `CLOUDFLARE_API_TOKEN`、无 `~/.wrangler` 登录态），`wrangler deploy` 与 `d1 execute --remote` 都执行不了。凭据请自己在本机注入，不要贴到聊天里。
2. 站点已构建通过，但**尚未 push**（等 Worker 先部署）。
3. 线上验收清单（部署后照这个打）：

```powershell
$api = "https://api.2kcardlab.top"
# 1) health：应为 q=1，rows 个位数，且 last_sync_by_platform 两端都有
curl.exe -s -D - -o NUL "$api/api/health"
# 2) 两端 stats 合并：第二次应 X-Cache: HIT
curl.exe -s -D - -o NUL "$api/api/cards/2757210/stats?platform=both&window=24h"
curl.exe -s -D - -o NUL "$api/api/cards/2757210/stats?platform=both&window=24h"
# 3) 旧参数仍逐字段兼容
curl.exe -s "$api/api/cards/2757210/stats?platform=pc&window=24h"
# 4) 单端空态（2710662 的 PC 端）
curl.exe -s "$api/api/cards/2710662/stats?platform=pc&window=24h"
# 5) 单卡 history 行读应远小于改造前
curl.exe -s -D - -o NUL "$api/api/cards/2710662/history?platform=consoles&window=24h&page_size=20"
# 6) internal 仍是 no-store
curl.exe -s -D - -o NUL "$api/internal/state"
```

4. 观察 24 小时后的 D1 行读曲线（Cloudflare 面板 D1 → Metrics），确认「单次日志页访问 ≈ 228 行、命中 ≈ 0 行」，再进入第三轮市场页重构。
