# D1 额度恢复窗口执行手册

适用：`docs/d1-rowread-audit.md` 那起事故（`auction_badges` 缺 `sale_id` 索引导致每日行读被一条预检查询吃光）。

**核心纪律：额度未恢复前不要尝试建索引。** 建索引本身要读一遍 `auction_badges`（约 28.5 万行 ≈ 当日额度 6%），额度耗尽时执行必然失败，还可能把迁移标记搞脏。

## 本地恢复脚本

仓库提供 `scripts/d1-recovery.mjs`，把「确认额度 → 应用迁移 → 校验索引 → 校验查询计划」串成带停止条件的步骤。它只处理索引，不会部署 Worker，也不会启用/暂停工作流。

```bash
# 默认只预览，不连接 Cloudflare
node scripts/d1-recovery.mjs

# 不连远端，使用本地 D1 验证整条流程
node scripts/d1-recovery.mjs --local

# 重置后、人工暂停 history-incremental 并确认额度已恢复后执行
node scripts/d1-recovery.mjs --apply --confirm-reset
```

`SELECT 1`、迁移或查询计划任一步失败，脚本都会立即停止。远端模式只执行索引迁移和查询计划校验；后续恢复采集、核对行读、部署 Worker 仍按下面手册人工确认。

## 时间点

- D1 免费额度按 **UTC 日**重置：`00:00 UTC` = **北京时间 08:00**。
- 恢复窗口建议：重置后 30 分钟内动手，先建索引再恢复采集。

## 执行顺序（固定，不跳步）

### 0. 暂停增量采集

避免刚恢复的额度立刻被 15 分钟一次的预检吃掉。

```bash
# 有权限时（本机无 gh / 无 token，通常由用户在网页上操作）
gh workflow disable history-incremental.yml
```

网页路径：`ftao88332-web/2kcn` → Actions → `history-incremental` → Disable workflow。
**只暂停这一个**：`prices-*` / `scrape` 写的是静态 JSON，不读 D1。

### 1. 确认额度已恢复

```bash
npx wrangler d1 execute 2kcardlab-history --remote --command "SELECT 1"
```

期望：`success: true`。若仍报 `exceeded D1's free tier daily row read limit`，说明还没到 00:00 UTC，**停下等待**。

### 2. 执行索引迁移

```bash
cd cloudflare/worker
npx wrangler d1 migrations apply 2kcardlab-history --remote
```

期望输出：`0002_badges_sale_index.sql ✅`。

### 3. 确认索引存在且查询计划命中

```bash
npx wrangler d1 execute 2kcardlab-history --remote --json \
  --command "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_badges_sale'"

npx wrangler d1 execute 2kcardlab-history --remote --json \
  --command "EXPLAIN QUERY PLAN SELECT sale_id, COUNT(*) FROM auction_badges WHERE sale_id IN ('x','y') GROUP BY sale_id"
```

判定标准：

- 索引查询必须返回 1 行 `idx_badges_sale`；
- 查询计划必须是 `SEARCH auction_badges USING COVERING INDEX idx_badges_sale (sale_id=?)`；
- 若仍是 `SCAN auction_badges …`，**停止后续步骤**，先查是不是索引没建上。

### 4. 恢复采集，跑一次 ingest 并核对行读

```bash
gh workflow enable history-incremental.yml   # 或在网页上 Enable
```

然后等一轮增量跑完（约 15 分钟），核对：

```bash
npx wrangler d1 insights 2kcardlab-history --sort-by reads --sort-direction DESC --timePeriod 1h --count 10
```

判定标准：

| 指标 | 修复前 | 修复后预期 |
| --- | --- | --- |
| 该预检查询单次平均行读 | 285,713 | 约 1,900（80 笔 × 约 24 枚徽章） |
| 该查询 24h 累计行读 | 18.86M | 约 12.7 万 |
| 徽章写入结果 | — | `badges_inserted` 与新增徽章数一致，重复提交不重复写 |

顺便确认徽章写入是否正确：取一笔刚入库的成交，对比 `auction_sales.badge_count` 与 `auction_badges` 里的行数。

### 5. 再部署错误语义与健康检查

索引确认生效后再部署 Worker（两件事分开，出问题好定位）：

```bash
cd cloudflare/worker
npx wrangler deploy
```

部署后立刻验证三件事：

```bash
curl -si https://api.2kcardlab.top/api/health                 # 期望 200 & body db:"ok"
curl -si https://api.2kcardlab.top/api/health                 # 再请求一次：命中缓存，期望 db:"unknown" + db_source:"cache"
curl -si "https://api.2kcardlab.top/api/cards/2710662/stats?platform=both&window=24h"   # 期望 200
```

若要验证 503 降级路径，不要在线上制造额度耗尽；本地用 `CACHE_ENABLED` 与假 D1 异常即可（见提交里的单元验证脚本思路）。

### 6. 观察两个增量周期 + 后续 24 小时

- 两个周期后：`d1 insights --timePeriod 1h --sort-by reads` 里预检查询应跌出首位或单次行读 ≈ 千级。
- 24 小时后：该库总行读应远低于 5M（预期 15～20 万），余量 ≥ 25 倍。
- 若总行读仍异常，先看是谁：`--sort-by reads --timePeriod 1d --count 20`，按查询逐条对到代码位置，不要先升套餐。

## 回退

| 回退对象 | 操作 | 影响 |
| --- | --- | --- |
| 索引 | `DROP INDEX idx_badges_sale;` | 立刻回到全表扫，行读重新爆量，只应在索引本身出问题时用 |
| Worker 错误语义 | `git revert <worker 提交>` + `wrangler deploy` | 退回 502 笼统错误、health 只有 ok |
| 采集 | 保持 Disable，直到索引问题定位清楚 | 只会造成数据缺口，不影响线上读 |

## 不属于本轮的东西

- 按 IP 限流、行读异常标记、额度阈值告警（下一轮可靠性加固）。
- 升级付费套餐（用户明确要求先不升）。
- 手机卡库改造（排在 D1 专项之后）。
