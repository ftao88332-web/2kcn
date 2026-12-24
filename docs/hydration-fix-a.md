# 修复 A：徽章墙排序改为确定性顺序（消除 React #425）

周期：第二轮稳定性专项 · Hydration A
日期：2026-12-24
范围：仅站点前端两文件。不涉及 Worker / API / D1 / 采集程序。

## 1. 问题回顾（来自 `docs/hydration-audit.md`）

`site/components/player/player-badges.tsx` 用未指定 locale 的 `String#localeCompare` 给同级徽章排序：

```ts
.sort((a, b) => b.tier - a.tier || a.zh.localeCompare(b.zh));
```

`localeCompare` 的排序结果取决于**运行环境的默认 locale**：

| 环境 | 默认 locale | 结果 |
| --- | --- | --- |
| 线上构建机（GitHub Actions / Linux） | 语义等同 `en-US` | 按英文字面排中文名 → 顺序 X |
| 浏览器 hydration（zh-CN） | `zh-CN` 拼音 | 顺序 Y |

静态 HTML 里的 DOM 顺序（X）与客户端首帧渲染顺序（Y）不一致 → React 复用文本节点失败 → `#425`（文本内容不匹配）。审计实测：`/player/2757210/` 35 枚徽章中 34 个位置不同，线上稳定 8 条 `#425`。

## 2. 修改内容

### 2.1 `site/lib/badge-lexicon.ts`：新增词库固定序号

词库 JSON 没有 `order` 字段，也不为此重构数据结构：`BADGES` 数组本身顺序稳定，直接取数组下标作为固定序号。

```ts
export const BADGE_BY_ID = new Map<string, BadgeDef>(BADGES.map((b) => [b.badge_id, b]));

/** 词库内的固定展示序号：徽章墙等列表用它做同级排序键。
 *  与 locale / ICU 无关，构建机与浏览器得到完全相同的顺序（避免 hydration 文本不匹配）。 */
export const BADGE_ORDER = new Map<string, number>(BADGES.map((b, i) => [b.badge_id, i]));
```

### 2.2 `site/components/player/player-badges.tsx`：替换比较器

```diff
 interface Owned {
   slug: string;
   tier: number;
   zh: string;
   en: string;
+  /** 词库固定序号；词库外为 null，排序时按 en 兜底 */
+  order: number | null;
   ...
 }
+
+/** 同级徽章的兜底比较：按 (order, en) 升序。
+ *  刻意不用 localeCompare —— 它依赖运行环境默认 locale，
+ *  构建机（Linux/en-US）与浏览器（zh-CN）会排出不同顺序，导致 React #425。 */
+function byFixedOrder(a: Owned, b: Owned): number {
+  const ao = a.order ?? Number.MAX_SAFE_INTEGER;
+  const bo = b.order ?? Number.MAX_SAFE_INTEGER;
+  if (ao !== bo) return ao - bo;
+  // 纯码位比较，不经过 ICU：任何环境结果一致
+  if (a.en !== b.en) return a.en < b.en ? -1 : 1;
+  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
+}

       .map(([slug, tier]) => {
         const def = BADGE_BY_ID.get(slug);
         ...
           zh: def?.name_zh_cn ?? slug.replace(/_/g, " "),
           en: def?.name_en ?? slug.replace(/_/g, " "),
+          order: BADGE_ORDER.get(slug) ?? null,
         };
       })
-      .sort((a, b) => b.tier - a.tier || a.zh.localeCompare(b.zh));
+      .sort((a, b) => b.tier - a.tier || byFixedOrder(a, b));
```

排序规则与用户要求一致：**tier 降序 → 词库固定序号升序 → 词库外按英文 key（纯码位 `<`/`>` 比较，不用 `localeCompare`）**。分组、筛选、计数、展示逻辑均未改动；收藏/比较等其它逻辑不涉及。

## 3. 验证

### 3.1 证伪实验：渲染路径已不依赖 locale

把 `String.prototype.localeCompare` 换成会抛错的桩，再跑新比较器（脚本 `.tmp/p2/check2.mjs`，用完即删）：

```
total: 35, trapHit: 0, newOrderOk: true
first8: 隔扣达人·4 花式上篮手·4 内线上篮高手·4 对抗上篮手·4 闪电启动·4 强力控球·4 起速专家·4 防守干扰·4
tierGroups: { "4": 13, "3": 20, "1": 2 }
```

`trapHit: 0` 说明新排序完全没有调用 `localeCompare`，因此构建机 locale 与浏览器 locale 不可能再产生差异；档位分组 13 / 20 / 2 与线上徽章档位统计一致。

对照旧代码（同一批 35 枚）：

| 比较器 | 前 6 位 |
| --- | --- |
| 旧 · `en-US` | 不倒翁, 内线上篮高手, 好斗者, 对抗上篮手, 强力控球, 死亡缠绕 |
| 旧 · `zh-CN` | 不倒翁, 对抗上篮手, 防守干扰, 隔扣达人, 好斗者, 花式上篮手 |
| 新 · 固定序号 | 隔扣达人, 花式上篮手, 内线上篮高手, 对抗上篮手, 闪电启动, 强力控球 |

### 3.2 静态产物顺序 = 客户端 DOM 顺序

生产构建（`next build`，2948/2948 页，`out/` 7553 文件 / 512.5 MB）后用 `python -m http.server 3102` 托管 `out/`，内置浏览器逐页核对：

| 页面 | 徽章数 | HTML 顺序（`title="名 · 档位"` 正则） | 浏览器 DOM 顺序 | hydration 报错 |
| --- | --- | --- | --- | --- |
| `/player/2757210/` | 35 | 隔扣达人 → 卡位魔王 | 完全一致（同 35 项、同序） | 0 |
| `/player/2761736/` | 43 | 花式上篮手 → 勾手专家 | 完全一致（同 43 项、同序） | 0 |
| `/players/` | — | — | — | 0 |
| `/market/` | — | — | — | 0 |

控制台仅剩已知的本地 CORS 报错（`127.0.0.1:3102` 不在 Worker 白名单，与本次改动无关，线上不存在）。

### 3.3 类型与工作区

- `npx tsc --noEmit` → exit 0
- `git diff --check` → 无输出
- `git status -sb` → 仅 `site/components/player/player-badges.tsx`、`site/lib/badge-lexicon.ts` 两个文件修改

### 3.4 局限（必须如实说明）

`#425` 只在**构建机 locale ≠ 浏览器 locale** 时才出现。本机（Windows，Node 默认 `zh-CN`）与服务端同 locale，本地无法复现该错误的"消失"。因此本轮判定依据是：

1. 证伪实验证明新比较器不触碰任何 locale API（结构上不可能再有差异）；
2. 构建产物顺序与浏览器渲染顺序逐一相同（文本节点可复用）；
3. 最终线上确认仍需根站重建后核对 `/player/2757210/` 的 `#425` 数量（预期 8 → 0）。

## 4. 影响文件

| 文件 | 改动 |
| --- | --- |
| `site/lib/badge-lexicon.ts` | +5 行：新增 `BADGE_ORDER` 导出 |
| `site/components/player/player-badges.tsx` | +17 / -2：`Owned.order` 字段、`byFixedOrder()` 比较器、排序调用点 |
| `docs/hydration-fix-a.md` | 本文件 |

未改动：Worker、API、D1、采集程序、UI 结构与文案、其它组件（`use-card-marks.ts` 未触碰）。

## 5. 回滚

```bash
git revert <本轮提交哈希>
```

回滚后徽章墙回到 `localeCompare` 排序，`#425` 会随根站重建重新出现在有徽章的详情页；其余功能不受影响。

## 6. 回归测试清单（下次动这块时照跑）

1. `npx tsc --noEmit`
2. `node` 桩实验：替换 `String.prototype.localeCompare` 为抛错桩 → 徽章排序仍产出 35 / 43 项
3. `next build` 后检索 `out/player/*/index.html` 的 `title="名 · 档位"` 序列，与浏览器 DOM 序列逐项比对
4. 线上（部署后）：`/player/2757210/` 控制台 `#425` 数为 0；`/players/`、`/market/` 无回归
5. 收藏相关（B 修复）回归：空收藏 / 单收藏 / 多收藏三态刷新均无 `#418`、`#423`
