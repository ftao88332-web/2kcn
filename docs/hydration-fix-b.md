# 第一轮修复（B）：use-favorites hydration 不一致

- 日期：2026-12-23
- 代码基线：`main` HEAD `8ce53809`（未提交、未推送、未部署）
- 范围：仅 `site/lib/use-favorites.ts`（1 文件，+18 / −3）
- 目标：消除由此 hook 引起的 React `#418` / `#423`；徽章排序（原因 A / `#425`）本轮不动

## 一、问题

`useFavorites` 在 `useState` 惰性初始化里同步读 `localStorage`：

```ts
const [favs, setFavs] = useState<Set<number>>(() => (typeof window === "undefined" ? new Set() : read()));
```

静态导出的 HTML 永远是无收藏态，客户端首帧却直接是「有收藏」，导致导航计数、「★ 已收藏」等文本/结构与 HTML 不符 → `#418`，随后整树退回客户端渲染 → `#423`。只要用户本地 `fav_v1` 非空，**任何页面**都会触发。

## 二、修改后

```ts
export function useFavorites() {
  const [favs, setFavs] = useState<Set<number>>(() => new Set()); // 首帧恒为空
  const [ready, setReady] = useState(false);

  useEffect(() => {                       // 挂载后读盘
    setFavs(read());
    setReady(true);
  }, []);

  useEffect(() => {                       // 读完才允许写盘
    if (!ready) return;
    localStorage.setItem(STORE, JSON.stringify([...favs]));
  }, [favs, ready]);
  // toggle / has / 返回结构 { favs, toggle, has } 完全不变
}
```

`ready` 守卫的作用：若没有它，挂载 effect 会先以空集合写盘，把用户已有收藏覆盖成 `[]`。

对外 API、`fav_v1` key、数据格式（`number[]` JSON）均未改变，7 个调用方（site-nav / player-hero / player-header / player-card / card-tile / home-favorites / players page）无需改动。

## 三、验证（真实浏览器，dev 与 build 双环境）

### 3.1 修复前后对照（`next dev`，同一份代码副本）

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| `/players/`，`fav_v1=[]` | 0 条 hydration 错误 | 0 条 |
| `/players/`，`fav_v1=[2710662]` | `#418` ×4 + `#423` ×1 | **0 条** |
| `/player/2710662/`，`fav_v1=[2710662,2757210]` | — | **0 条**，Hero 显示「★ 已收藏」，`fav_v1` 保持两个 ID |
| 刷新页面 | — | **0 条**，收藏恢复、导航「收藏 2」 |

> dev 下唯一其余报错是 Next devtools 注入的 `data-inspector-id` 属性警告，空收藏时同样存在，生产构建里不出现。

### 3.2 生产构建验证（`next build` + 静态托管 `out/`）

构建结果：`✓ Compiled successfully`，2948/2948 静态页，`out/` 7557 文件 / 512.3 MB。

| 场景 | 结果 |
| --- | --- |
| `/player/2710662/`，`fav_v1=[2710662,2757210]` | **0 条** hydration 错误；Hero「★ 已收藏」；两个 ID 未被清空 |
| `/players/`，有 2 个收藏 | **0 条**；导航「收藏 2」 |
| `/players/`，`fav_v1=[]` | **0 条** |
| `/player/2757210/` | 0 条 `#418/#423`；**`#425` 本地不复现**（本机 Node locale 为 zh-CN，与服务端/客户端排序一致，属原因 A，符合预期） |

其余控制台错误只有 `api.2kcardlab.top` 的 CORS 拦截（本地 `127.0.0.1:3102` 不在 Worker 白名单），与本次改动无关。

### 3.3 功能回归

| 用例 | 结果 |
| --- | --- |
| 取消收藏（点「★ 已收藏」） | 按钮变「☆ 收藏」，`fav_v1` 变 `[2757210]` |
| 重新收藏 | 变「★ 已收藏」，`fav_v1` 变 `[2757210,2710662]` |
| 刷新 | 状态与存储一致 |
| 多 ID | `[2710662,2757210]` 正常渲染、计数 2 |
| `/players/?fav=1` | 只筛出 2 张收藏卡 |
| 无收藏用户 | 空集合初始化，无报错，不产生脏数据 |

### 3.4 类型与仓库检查

- `npx tsc --noEmit` → exit 0
- `git diff --check` → exit 0（唯一输出是 `core.autocrlf` 的 LF/CRLF 提示，文件本身仍是 LF，HEAD 版本亦为 LF，diff 仅 18/3 行）
- `git status --porcelain` → `M site/lib/use-favorites.ts`、`?? docs/hydration-audit.md`（本轮新增的审计报告，未提交）

## 四、未做 / 待确认

- **未提交、未推送、未部署**（按要求）。
- 生产构建产出的 `out/`（512.3 MB）随之更新，属 gitignore 内的构建产物，不影响仓库状态。
- 线上验收仍需部署后执行：`/player/2710662/`、`/players/` 在带收藏状态下应无 `#418/#423`；`/player/2757210/` 的 `#425` 预计仍在，属第二轮（A）范围。
- 原因 A（`player-badges.tsx` 排序依赖 locale）本次完全未触碰。

## 五、回滚

单文件改动，回滚即 `git checkout -- site/lib/use-favorites.ts`（或 revert 该提交）；无数据迁移、无 schema、无 Worker/API 变更，回滚无残留。
