# 2K Card Lab：React Hydration 报错只读审计（#425 / #418 / #423）

- 审计时间：2026-12-23（北京 16:40–17:00）
- 审计对象：线上 `https://2kcardlab.top`（根站 `src=9432c68c…`）+ 本地 `E:\wy\2k\site`
- 代码基线：`main` HEAD `8ce53809`（未改动任何源码）
- 本阶段严格只读：未修改源码、未提交、未部署、未动 Worker / API / D1

---

## 一、结论摘要

线上三个报错来自**两个互相独立的原因**，都能定位到具体文件和行，并且都能在线上复现、关闭即消失：

| 编号 | 触发原因 | 代码位置 | 证据强度 |
| --- | --- | --- | --- |
| `#425` 文本内容与服务端 HTML 不一致 | 徽章收藏墙用 `localeCompare` 排中文名，**排序结果随运行环境的默认 locale 变化**：构建机（Linux，默认 locale 解析为 `en-US`）与浏览器（`zh-CN`）排出不同顺序 | `site/components/player/player-badges.tsx:39` | 强：三份顺序（线上 HTML / 浏览器 DOM / 两种 locale 复算）逐项吻合，35 个徽章 34 个位置不同 |
| `#418` 服务端 HTML 与客户端不匹配 → 整树重建 | 收藏 hook 在 `useState` 惰性初始化里**同步读 localStorage**，首帧就带出「★ 已收藏」「收藏 1」，而静态 HTML 是「☆ 收藏」、无计数 | `site/lib/use-favorites.ts:20` | 强：注入一条收藏后，同一张卡从 0 条错误变 4 条；移除后回到 0 条 |
| `#423` hydration 过程报错后整树退回客户端渲染 | 上面两个报错的结果（React 的兜底行为），不是独立原因 | — | — |

关键推论：**这也是为什么只有部分页面报错**——徽章数量为 0 的卡（如 2710662）不渲染徽章网格，就不会有 `#425`；本地从未收藏过的浏览器环境不谈收藏，就不会有 `#418`。线上两个原因叠加，才三个编号一起出现。

---

## 二、三个错误编号的实际含义

React 生产构建里错误被压缩成编号，官方解码页给的是原文：

| 编号 | 官方原文 | 在本站的对应现象 |
| --- | --- | --- |
| `#425` | Text content does not match server-rendered HTML. | 徽章网格里同一位置的名字不同（服务端排的是「内线上篮高手」，客户端排的是「对抗上篮手」） |
| `#418` | Hydration failed because the server rendered HTML didn't match the client. As a result this tree will be regenerated on the client.（并明确列出诱因：`Date.now()`/`Math.random()` 这类变量输入、**与服务端不一致的本地化格式化**、`typeof window` 分支、外部可变数据、非法标签嵌套、浏览器扩展改 HTML） | 首帧多出「★ 已收藏」按钮文案与导航「收藏 1」计数 |
| `#423` | There was an error while hydrating but React was able to recover by instead client rendering the entire root. | 上面两个报错后的兜底：整页改为客户端渲染，用户可见的后果是首屏闪烁/内容被重建 |

注意 `#418` 的诱因清单里同时点了「本地化格式化」和「变量输入」两类，本次审计正是把这两类逐条排掉后，锁定到具体两处。

---

## 三、取证方法（全部只读）

1. **线上 HTML 取顺序**：`curl https://2kcardlab.top/player/2757210/`，按出现顺序抽取 `title="<徽章中文名> · <档位>"`，得到 35 条服务端顺序。
2. **浏览器 DOM 取顺序**：内置浏览器新开标签加载同一 URL，读取徽章网格的 `title` 顺序（hydration 失败后 React 已用客户端渲染重建），得到 35 条客户端顺序。
3. **locale 复算**：把 35 条名字按「档位降序 + `localeCompare`」在 Node 里分别用默认 locale、`en-US`、`en`、`zh-CN`、`zh-Hans-CN`、`und` 复算，与上面两份顺序比对。
4. **控制台取证**：同一 URL 反复新开标签，读 `dev.logs` 的 error 级条目。
5. **dev 对照环境**：把 `site` 复制到 `E:\wy\2k\.tmp\hydration-audit\site`（`node_modules` 用 junction 指回原目录），在副本里跑 `next dev -p 3100`，用非压缩 React 拿完整报错；副本内还临时把服务端时钟拨快 8 小时做对照实验。**副本已删除，原仓库工作区保持干净（`git status` 无改动）。**

---

## 四、原因 A：徽章墙按默认 locale 排序（#425）

### 4.1 代码

`site/components/player/player-badges.tsx`

```tsx
const owned = useMemo<Owned[]>(() => {
  return Object.entries(badges)
    ...
    .sort((a, b) => b.tier - a.tier || a.zh.localeCompare(b.zh));   // ← 第 39 行
}, [badges]);
```

`a.zh.localeCompare(b.zh)` **没有指定 locale**，于是：

- 构建/服务端渲染时用的是 Node 进程的默认 locale（GitHub Actions 的 Linux 上解析为 `en-US`）；
- 浏览器用的是用户 locale（这里是 `zh-CN`，按拼音排）。

中文名在这两套 collation 下顺序不同，于是静态 HTML 的网格顺序 ≠ 客户端首帧的网格顺序 → 每个位置的中文名文本都不匹配 → `#425` 被反复抛出（一次 load 观测到 8 条）。

### 4.2 三份顺序对照（`/player/2757210/`，35 枚徽章）

| 来源 | 前 6 个（名人堂组） |
| --- | --- |
| 线上 HTML（CI 构建，en-US） | 不倒翁、**内线上篮高手、好斗者、对抗上篮手、强力控球、死亡缠绕** |
| 浏览器 DOM（zh-CN） | 不倒翁、**对抗上篮手、防守干扰、隔扣达人、好斗者、花式上篮手** |
| 本地 `out/`（本机 Windows 构建，Node 默认 locale = zh-CN） | 与浏览器 DOM 完全一致 |

按位置逐项比对：

```
总徽章 = 35   位置不同 = 34   位置相同 = 1（只有首位「不倒翁」相同）
```

### 4.3 locale 复算结果（决定性证据）

```
node default locale = zh-CN
undefined    matchDeployed: false  matchClientDOM: true
en-US        matchDeployed: true   matchClientDOM: false
en           matchDeployed: true   matchClientDOM: false
zh-CN        matchDeployed: false  matchClientDOM: true
zh-Hans-CN   matchDeployed: false  matchClientDOM: true
und          matchDeployed: false  matchClientDOM: true
```

即：**线上 HTML 的顺序 = `en-US` 排序结果；浏览器顺序 = `zh-CN` 排序结果**，两者必然不一致。

### 4.4 为什么本地 dev 复现不出来

本机 Windows 的 Node 默认 locale 就是 `zh-CN`（见上面第一行），和浏览器一致 → 服务端与客户端排出同一顺序 → dev 不报错。这也解释了「本地一切正常、上线就报」的现象，并排除了这一条是「时钟/时区」问题的可能。

### 4.5 为什么只有部分详情页报错

| 卡片 | 徽章数 | 渲染路径 | #425 |
| --- | --- | --- | --- |
| 2757210 Ben Simmons | 35（名人堂 13 / 黄金 20 / 青铜 2） | 网格（`owned.length > 0`） | 有，8 条 |
| 2710662 Jaron Pierre Jr. | 0 | 提前返回 `<p>该卡暂无已收录徽章。</p>` | 无，0 条 |

---

## 五、原因 B：收藏 hook 在首帧读 localStorage（#418 / #423）

### 5.1 代码

`site/lib/use-favorites.ts`

```ts
const isBrowser = typeof window !== "undefined";

function read(): Set<number> {
  if (!isBrowser) return new Set();
  const raw = JSON.parse(localStorage.getItem(STORE) || "[]");   // STORE = fav_v1
  return new Set(...);
}

export function useFavorites() {
  // ↓ 第 20 行：惰性初始化里同步读盘，客户端首帧就带出真实收藏
  const [favs, setFavs] = useState<Set<number>>(() => (typeof window === "undefined" ? new Set() : read()));
  useEffect(() => { localStorage.setItem(STORE, JSON.stringify([...favs])); }, [favs]);
  ...
}
```

静态导出的 HTML 永远是「空收藏」状态（构建时 `window` 不存在），而客户端首帧直接是「有收藏」，于是 DOM 结构和文本都不一样。

### 5.2 受影响的渲染点（都是首帧可见）

| 位置 | 渲染内容 |
| --- | --- |
| `site/components/site-nav.tsx:23` | 收藏图标 `fill-amber-300` + `收藏 {favs.length}`（整站每页都在） |
| `site/components/player/player-hero.tsx:53` | 按钮文案 `★ 已收藏` / `☆ 收藏` |
| `site/components/player/player-header.tsx:56` | 同上（旧版头部，仍在代码里） |
| `site/components/player-card.tsx:40`、`site/components/card-tile.tsx:11` | 卡片右上角星标填充状态 |
| `site/app/players/page.tsx:62`、`site/components/home-favorites.tsx:14` | 卡库「只看收藏」、首页收藏区 |

### 5.3 实验（同一张卡，只改浏览器 localStorage）

| 页面 | `fav_v1` | 控制台 |
| --- | --- | --- |
| `/player/2710662/` | `[]`（无收藏） | 0 条 |
| `/player/2710662/` | `[2710662]`（有收藏） | `#418` ×3 + `#423` ×1 |
| `/players/` | `[]` | 0 条 |
| `/players/` | `[2710662]` | `#418` ×3 + `#423` ×1 |

注入后页面确实变成「★ 已收藏」「收藏 1」——即客户端首帧与 HTML 不同，报错随之出现；实验后已把 `fav_v1` 还原成 `[]`。

对比参照：`site/lib/use-card-marks.ts` 是**正确写法**（首帧用 `EMPTY`，`useEffect` 里读盘 + 监听 `storage`/`sk-marks`），`site/app/rankings/page.tsx:52` 也注释了「localStorage 只能在挂载后读」。说明项目里已有正确范式，只有收藏这个 hook 漏了。

---

## 六、排查过但**排除**的怀疑项（附理由）

| 怀疑 | 检查结论 |
| --- | --- |
| `Date.now()` 相对时间（「x 小时前」） | `data-stamp.tsx:34`、`price-block.tsx:20`、`auction-history.tsx:113`、`history-api.ts:135/253`、`sold-time-label.tsx:37` 都会算「距今多久」，但都在数据为 `null` 时提前返回：静态 HTML 里 `/player/2757210/` 的正文**不含任何相对时间文案**（`小时前/分钟前/天前/刚刚` 命中数均为 0）。用 dev 副本把服务端时钟拨快 8 小时复测，仍无 mismatch。 |
| 时区导致的日期格式化差异（CI 是 UTC，用户是 +8） | `toLocaleString` 全部显式指定 locale；且 `/players` 的「行情快照 {时间}」线上 HTML 里命中 0 次（数据是挂载后取的）→ 不参与 hydration。 |
| `Math.random()` | 仅 `lib/rankings.ts` 的 `defaultDoc()` 生成 id，且 `rankings/page.tsx` 首帧 `doc === null`，读盘在 `useEffect` 内 → 安全。 |
| `window` / `navigator` 分支 | `use-prices.ts`、`use-card-marks.ts`、`search-suggest.tsx`（`panelWidth` 为 0 时走同一分支）、`clipboard`（只在点击事件里）→ 首帧一致。 |
| `usePrices` 进程内缓存 | 只在 SPA 导航时命中；首屏加载缓存为空 → 不构成 hydration 差异。 |
| `imgOk`、空徽章分支、排行/阵容/比较页 | 结构确定，或无 SSR 内容。 |
| Cloudflare 邮件混淆（footer 邮箱被改写成 `[email protected]`） | 确实让「服务端 HTML 文本」与「DOM 文本」不同，但 `/players` 有同样的 footer 且 0 错误 → **不是** #425 的触发点；仅作低置信度噪声记录，后续若要彻底消除可考虑关闭 Scrape Shield 的邮箱混淆或改成图片。 |

---

## 七、是否多个独立原因

**是，两个，互相独立，可单独复现、可单独消除：**

1. 原因 A（徽章 locale 排序）→ 只影响有徽章的详情页 → `#425`。
2. 原因 B（收藏首帧读盘）→ 影响所有页面的导航，以及详情页 Hero / 卡片星标 → `#418` + `#423`。

只要两个都修，三个编号会同时消失；只修一个，另一个仍会报（编号不同）。

---

## 八、最小修改方案（本轮未执行，等确认）

### A. 徽章顺序：改成与 locale 无关

三选一，改动都只有一行：

```tsx
// A1（推荐）用数据里的固定顺序做 tiebreak，与任何 locale 无关
.sort((a, b) => b.tier - a.tier || a.order - b.order)          // a.order 来自徽章字典的插入下标

// A2 用英文名做 tiebreak：ASCII 排序在 Node / 浏览器完全一致
.sort((a, b) => b.tier - a.tier || a.en.localeCompare(b.en, "en"))

// A3 保留拼音观感，显式指定 locale（比现状好，但仍依赖两端 ICU 版本一致，不如 A1/A2 稳）
.sort((a, b) => b.tier - a.tier || a.zh.localeCompare(b.zh, "zh-Hans-CN"))
```

- A1 需要 `lib/services/badges.ts` 暴露一个稳定的 `order`（`BADGE_BY_ID` 本来就有 Map 插入顺序，取 `[...BADGE_BY_ID.keys()].indexOf(slug)` 或预先建一份 `slug → index` 表即可，不新增数据、不改 Worker）。
- 排序只在展示层，不改徽章等级映射、不改数据。

### B. 收藏 hook：改成挂载后读

```ts
export function useFavorites() {
  const [favs, setFavs] = useState<Set<number>>(() => new Set());   // 首帧恒为空，与 HTML 一致
  const [ready, setReady] = useState(false);

  useEffect(() => { setFavs(read()); setReady(true); }, []);        // 挂载后再读盘

  useEffect(() => {
    if (!ready) return;                                             // ← 关键：读完再允许写，避免首帧把 [] 覆盖回 localStorage
    localStorage.setItem(STORE, JSON.stringify([...favs]));
  }, [favs, ready]);
  ...
}
```

要点：**必须加 `ready` 守卫**，否则首帧的空集合会在 effect 里把用户已有收藏写成 `[]`（这是本次改动最容易踩的坑）。等价的另一种写法是 `useSyncExternalStore`（`getServerSnapshot` 返回空集合）。

---

## 九、修复后的回归测试方案

### 9.1 构建期（可在 CI 里加一条断言，避免回归）

1. 用两种 locale 复算同一批徽章名，断言顺序完全一致：
   ```powershell
   node -e "const n=[...]; const a=[...n].sort((x,y)=>x.localeCompare(y,'en-US')); const b=[...n].sort((x,y)=>x.localeCompare(y,'zh-CN')); console.log(a.join()===b.join()?'OK':'FAIL')"
   ```
   （修复后因为不再用 `localeCompare`，这条断言必然通过；仍保留可防止有人改回去。）
2. 构建后从 `out/player/2757210/index.html` 抽 `title="…· 档位"` 顺序，与本机浏览器 DOM 顺序比对，必须一致。

### 9.2 线上（每组都要 0 条 `#425/#418/#423`）

| 场景 | 页面 | localStorage | 期望 |
| --- | --- | --- | --- |
| 有徽章卡 / 无收藏 | `/player/2757210/` | `fav_v1=[]` | 0 条错误，徽章顺序与 HTML 一致 |
| 无徽章卡 / 无收藏 | `/player/2710662/` | `fav_v1=[]` | 0 条错误 |
| 有收藏（两种卡） | 同上两张 | `fav_v1=[2757210]` | 0 条错误，且首帧后正确显示「★ 已收藏」「收藏 1」 |
| 卡库页 + 收藏 | `/players/` | 有 / 无收藏 | 均 0 条错误 |
| 首页 / 排名 / 市场 | `/`、`/rankings/`、`/market/` | 有 / 无收藏 | 均 0 条错误 |

### 9.3 功能回归（不能为了消错把功能改坏）

- 点收藏 → 刷新后仍是「★ 已收藏」，`fav_v1` 内容正确，**不被清空**。
- 导航「收藏 N」计数正确，点进 `/players/?fav=1` 能筛出收藏。
- 徽章网格的档位/分类筛选仍然可用，档位计数（全部/青铜/黄金/名人堂）不变。
- 卡片星标、`use-card-marks` 角标、`sk-marks` 事件联动不受影响。
- 不新增任何网络请求（本轮修复不涉及数据层）。

---

## 十、预计影响文件清单

| 文件 | 改动 | 风险 |
| --- | --- | --- |
| `site/components/player/player-badges.tsx` | 第 39 行排序键（A1 或 A2） | 低：仅展示顺序 |
| `site/lib/services/badges.ts` | 仅 A1 方案需要：导出稳定序号 | 低：纯常量 |
| `site/lib/use-favorites.ts` | 首帧空集合 + 挂载后读盘 + `ready` 写守卫 | 中：写守卫漏了会清空用户收藏，必须按 9.3 逐项验 |

不涉及：Worker、API、D1 schema、采集链路、价格生成、徽章等级映射、构建产物与双路由。

---

## 十一、未覆盖范围与说明

- 本次逐页实机验证了 `/player/2757210/`、`/player/2710662/`、`/players/`；`/`、`/market/`、`/compare/`、`/lineup/`、`/rankings/` 只做了代码级排查（其 SSR 主体为空数据或结构确定），未逐页抓错。修复后建议按 9.2 表逐页过一遍。
- 本轮未修改任何文件（除新增本报告），未提交、未部署；临时 dev 副本 `E:\wy\2k\.tmp\hydration-audit\` 已删除，`E:\wy\2k\site\node_modules` 完好，`git status` 干净。
- 若确认采用 A1+B，我建议仍按「一轮只解决一类改动」推进：先修 B（or 先 A）单独验证一次线上，再修另一个——两个错误编号不同，可以各自独立验收。
