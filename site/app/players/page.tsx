"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { priceOfId, fmtMt, PLATFORMS, IndexCard } from "@/lib/core";
import { usePrices } from "@/lib/use-prices";
import { TIER_CN, TIER_EN, rarity } from "@/lib/i18n";
import CardTile from "@/components/card-tile";
import SearchSuggest from "@/components/search-suggest";
import SeriesIcon from "@/components/series-icon";
import { useFavorites } from "@/lib/use-favorites";
import { CARDS, QueryCard, stat, positionsOf } from "@/lib/services/cards";

const ALL = CARDS as QueryCard[];
const PAGE = 60;

const POS = ["PG", "SG", "SF", "PF", "C"];

/** 默认排序：游戏内真实出卡日期降序（最新出卡） */
const DEFAULT_SORT = "release_date";
/** 最近这几天内出的卡打「新卡」标 */
const NEW_DAYS = 7;

/** 可排序维度：键 → 中文标题（下拉里的完整清单） */
const SORTS: { key: string; label: string }[] = [
  { key: "release_date", label: "最新出卡" },
  { key: "overall", label: "总评" },
  { key: "price", label: "价格" },
  { key: "badge_count", label: "徽章数" },
  { key: "shot_3pt", label: "三分" },
  { key: "shot_mid", label: "中距离" },
  { key: "driving_layup", label: "上篮" },
  { key: "ball_handle", label: "运球" },
  { key: "speed", label: "速度" },
  { key: "speed_with_ball", label: "持球速度" },
  { key: "perimeter_defense", label: "外防" },
  { key: "interior_defense", label: "内防" },
  { key: "offensive_rebound", label: "攻板" },
  { key: "defensive_rebound", label: "防板" },
  { key: "height_cm", label: "身高" },
  { key: "released_at", label: "数据入库" },
];

/** 常用排序：一键切换，方向写死在按钮里，不用再点升降序 */
const QUICK_SORTS: { key: string; label: string; desc: boolean }[] = [
  { key: "release_date", label: "最新出卡", desc: true },
  { key: "overall", label: "总评最高", desc: true },
  { key: "shot_3pt", label: "三分最高", desc: true },
  { key: "badge_count", label: "徽章最多", desc: true },
  { key: "price", label: "价格最高", desc: true },
  { key: "price", label: "价格最低", desc: false },
  { key: "speed_with_ball", label: "持球最快", desc: true },
];

type Basis = "co" | "pc" | "a";

/** 卡库只保留：位置 / 卡种 / 球队 / 赛季 + 具体系列 */
interface Filters {
  q: string;
  pos: string[];
  tier: string[];
  team: string;
  season: string;
  theme: string;
}

const emptyFilters = (): Filters => ({
  q: "", pos: [], tier: [], team: "", season: "", theme: "",
});

/** 索引里的关键属性（索引不带 attrs，统一走 stats） */
function attrNum(c: IndexCard, key: string): number | null {
  return stat(c as QueryCard, key);
}

export default function PlayersPage() {
  const { doc } = usePrices();
  const { has: isFav } = useFavorites();
  const [onlyFav, setOnlyFav] = useState(false);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [sortKey, setSortKey] = useState(DEFAULT_SORT);
  const [sortDesc, setSortDesc] = useState(true);
  const [basis, setBasis] = useState<Basis>("a");
  const [view, setView] = useState<"grid" | "table">("grid");
  const [shown, setShown] = useState(PAGE);
  const [ready, setReady] = useState(false);
  const [showTop, setShowTop] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 700);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const teams = useMemo(() => [...new Set(ALL.map((c) => c.team).filter(Boolean) as string[])].sort(), []);
  const seasons = useMemo(() => [...new Set(ALL.map((c) => c.collection).filter(Boolean) as string[])].sort(), []);
  /** 具体系列（theme），跟随所选赛季收敛 */
  const themes = useMemo(() => {
    const list = ALL
      .filter((c) => (filters.season ? c.collection === filters.season : true))
      .map((c) => c.theme)
      .filter(Boolean) as string[];
    return [...new Set(list)].sort();
  }, [filters.season]);
  const tiers = useMemo(() => {
    const m = new Map<number, number>();
    for (const c of ALL) if (c.tier != null) m.set(c.tier, (m.get(c.tier) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, []);

  const priceOf = useCallback((c: IndexCard) => priceOfId(doc, c.id, basis), [doc, basis]);

  // 首帧读 URL 还原筛选，刷新/分享后状态一致
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const f = emptyFilters();
    f.q = sp.get("q") ?? "";
    f.pos = (sp.get("pos") ?? "").split(",").filter(Boolean);
    f.tier = (sp.get("tier") ?? "").split(",").filter(Boolean);
    f.team = sp.get("team") ?? "";
    f.season = sp.get("season") ?? sp.get("coll") ?? "";
    f.theme = sp.get("theme") ?? "";
    setFilters(f);
    const sk = sp.get("sort");
    if (sk && SORTS.some((s) => s.key === sk)) setSortKey(sk);
    if (sp.get("desc")) setSortDesc(sp.get("desc") !== "0");
    const bs = sp.get("basis");
    if (bs === "co" || bs === "pc" || bs === "a") setBasis(bs);
    if (sp.get("view") === "table") setView("table");
    setOnlyFav(sp.get("fav") === "1");
    setReady(true);
  }, []);

  // 筛选变化写回 URL（不新增历史记录）
  useEffect(() => {
    if (!ready) return;
    const sp = new URLSearchParams();
    if (filters.q.trim()) sp.set("q", filters.q.trim());
    if (filters.pos.length) sp.set("pos", filters.pos.join(","));
    if (filters.tier.length) sp.set("tier", filters.tier.join(","));
    if (filters.team) sp.set("team", filters.team);
    if (filters.season) sp.set("season", filters.season);
    if (filters.theme) sp.set("theme", filters.theme);
    if (sortKey !== DEFAULT_SORT) sp.set("sort", sortKey);
    if (!sortDesc) sp.set("desc", "0");
    if (basis !== "a") sp.set("basis", basis);
    if (view === "table") sp.set("view", "table");
    if (onlyFav) sp.set("fav", "1");
    const qs = sp.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [ready, filters, sortKey, sortDesc, basis, view, onlyFav]);

  const filtered = useMemo(() => {
    const kw = filters.q.trim().toLowerCase();
    return ALL.filter((c) => {
      if (filters.pos.length && !filters.pos.some((p) => positionsOf(c).includes(p))) return false;
      if (filters.tier.length && !filters.tier.includes(String(c.tier))) return false;
      if (filters.team && c.team !== filters.team) return false;
      if (filters.season && c.collection !== filters.season) return false;
      if (filters.theme && c.theme !== filters.theme) return false;
      if (onlyFav && !isFav(c.id)) return false;
      if (kw && ![c.name, c.team, c.theme, c.collection].some((v) => (v ?? "").toLowerCase().includes(kw))) return false;
      return true;
    });
  }, [filters, onlyFav, isFav]);

  const sorted = useMemo(() => {
    const arr = filtered.slice();
    const dir = sortDesc ? -1 : 1;
    const num = (c: QueryCard, key: string): number => {
      if (key === "price") return priceOf(c) ?? -1;
      if (key === "overall") return c.overall ?? -1;
      if (key === "badge_count") return c.badge_count ?? -1;
      if (key === "height_cm") return c.height_cm ?? -1;
      if (key === "release_date") {
        // 真实出卡日期优先；缺失用入库时间兜底（不丢卡）
        const d = c.release_date ?? c.released_at;
        return d ? Date.parse(d) : -1;
      }
      if (key === "released_at") return c.released_at ? Date.parse(c.released_at) : -1;
      return attrNum(c, key) ?? -1;
    };
    arr.sort((a, b) => {
      const va = num(a, sortKey);
      const vb = num(b, sortKey);
      // 平局按总评、再按卡 id 倒序，保证同批次内排列稳定、不跳动
      const tie = (x: QueryCard, y: QueryCard) =>
        (y.overall ?? 0) - (x.overall ?? 0) || y.id - x.id;
      if (va === -1 && vb === -1) return tie(a, b);
      if (va === -1) return 1;
      if (vb === -1) return -1;
      return (va - vb) * dir || tie(a, b);
    });
    return arr;
  }, [filtered, sortKey, sortDesc, priceOf]);

  useEffect(() => setShown(PAGE), [filters, sortKey, sortDesc, basis, view]);
  const list = sorted.slice(0, shown);

  // 「新卡」判定放在挂载后算，避免静态导出时与服务端日期不一致
  const [today, setToday] = useState("");
  useEffect(() => setToday(new Date().toISOString().slice(0, 10)), []);
  const newCutoff = useMemo(() => {
    if (!today) return "";
    const t = new Date(`${today}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() - NEW_DAYS);
    return t.toISOString().slice(0, 10);
  }, [today]);
  const isNewCard = (c: QueryCard) => Boolean(newCutoff && c.release_date && c.release_date >= newCutoff);
  const toggle = (arr: string[], v: string) => arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];

  const activeTags = [
    ...filters.pos.map((p) => ({ k: `pos:${p}`, label: `位置 ${p}`, clear: () => setFilters({ ...filters, pos: toggle(filters.pos, p) }) })),
    ...filters.tier.map((t) => ({ k: `tier:${t}`, label: `卡种 ${TIER_CN[Number(t)] ?? t}`, clear: () => setFilters({ ...filters, tier: toggle(filters.tier, t) }) })),
    ...(filters.team ? [{ k: "team", label: filters.team, clear: () => setFilters({ ...filters, team: "" }) }] : []),
    ...(filters.season ? [{ k: "season", label: filters.season, clear: () => setFilters({ ...filters, season: "", theme: "" }) }] : []),
    ...(filters.theme ? [{ k: "theme", label: filters.theme, clear: () => setFilters({ ...filters, theme: "" }) }] : []),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="text-xl font-bold text-white">球员卡</h1>
        <span className="text-xs text-slate-500">
          共 {ALL.length} 张 · 筛选出 {filtered.length} 张
          {doc?.ts && ` · 行情快照 ${new Date(doc.ts).toLocaleString("zh-CN", { hour12: false })}`}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setOnlyFav((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs ${onlyFav ? "border-amber-400/60 bg-amber-400/10 text-amber-300" : "border-court-600 text-slate-400"}`}>
            {onlyFav ? "★ 只看收藏" : "☆ 收藏"}
          </button>
          <div className="flex overflow-hidden rounded-lg border border-court-600 text-xs">
            {(["grid", "table"] as const).map((v) => (
              <button key={v} onClick={() => setView(v)}
                className={`px-2.5 py-1.5 ${view === v ? "bg-accent/20 text-accent" : "text-slate-400"}`}>
                {v === "grid" ? "卡片" : "表格"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 筛选栏：位置 / 卡种 / 球队 / 赛季 + 具体系列 */}
      <div className="space-y-3 rounded-xl border border-court-600 bg-court-800 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <SearchSuggest
            value={filters.q}
            onChange={(v) => setFilters({ ...filters, q: v })}
            placeholder="搜索球员 / 球队 / 系列"
            showAllLink={false}
            wrapperClassName="relative w-72"
            panelWidth={420}
            inputClassName="w-full rounded-lg border border-court-600 bg-court-900 px-3 py-2 text-sm text-ink outline-none placeholder:text-slate-500 focus:border-accent"
          />
          <select value={basis} onChange={(e) => setBasis(e.target.value as Basis)}
            className="rounded-lg border border-court-600 bg-court-900 px-2 py-1.5 text-xs text-ink outline-none">
            <option value="a">综合价</option>
            {PLATFORMS.map((p) => <option key={p.key} value={p.key}>{p.label}价</option>)}
          </select>
          <button onClick={() => setFilters(emptyFilters())}
            className="rounded-lg border border-court-600 px-2.5 py-1.5 text-xs text-slate-400 hover:text-rose-300">
            重置
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">位置</span>
            {POS.map((p) => (
              <button key={p} onClick={() => setFilters({ ...filters, pos: toggle(filters.pos, p) })}
                className={`rounded-md border px-2 py-1 text-xs ${filters.pos.includes(p) ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400"}`}>
                {p}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">卡种</span>
            {tiers.map(([t, n]) => {
              const on = filters.tier.includes(String(t));
              return (
                <button key={t} onClick={() => setFilters({ ...filters, tier: toggle(filters.tier, String(t)) })}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition ${on ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400 hover:border-slate-500"}`}
                  title={`${TIER_CN[t] ?? t} ${TIER_EN[t] ?? ""} · ${n} 张`}>
                  <SeriesIcon tier={t} size={16} />
                  <span>{TIER_CN[t] ?? t}</span>
                  <span className={`font-mono text-[10px] ${on ? "text-accent/80" : "text-slate-500"}`}>{n}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 排序：常用维度一键切换（方向已内置），其余维度走下拉 */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-court-700/70 pt-3">
          <span className="text-[11px] text-muted">排序</span>
          {QUICK_SORTS.map((s) => {
            const on = sortKey === s.key && sortDesc === s.desc;
            return (
              <button key={`${s.key}-${s.desc}`}
                onClick={() => { setSortKey(s.key); setSortDesc(s.desc); setShown(PAGE); }}
                className={`rounded-md border px-2 py-1 text-xs transition ${on ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400 hover:text-ink"}`}>
                {s.label}
              </button>
            );
          })}
          <select value={QUICK_SORTS.some((s) => s.key === sortKey && s.desc === sortDesc) ? "" : sortKey}
            onChange={(e) => { if (e.target.value) { setSortKey(e.target.value); setShown(PAGE); } }}
            className="rounded-md border border-court-600 bg-court-900 px-2 py-1 text-xs text-ink outline-none">
            <option value="">更多排序…</option>
            {SORTS.filter((s) => !QUICK_SORTS.some((q) => q.key === s.key)).map((s) => (
              <option key={s.key} value={s.key}>按 {s.label}</option>
            ))}
          </select>
          <button onClick={() => { setSortDesc((d) => !d); setShown(PAGE); }}
            className="rounded-md border border-court-600 px-2 py-1 text-xs text-slate-300">
            {sortDesc ? "↓ 降序" : "↑ 升序"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select value={filters.team} onChange={(e) => setFilters({ ...filters, team: e.target.value })}
            className="rounded-lg border border-court-600 bg-court-900 px-2 py-1.5 text-xs text-ink outline-none">
            <option value="">全部球队</option>
            {teams.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={filters.season}
            onChange={(e) => setFilters({ ...filters, season: e.target.value, theme: "" })}
            className="rounded-lg border border-court-600 bg-court-900 px-2 py-1.5 text-xs text-ink outline-none">
            <option value="">全部赛季 / 系列</option>
            {seasons.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={filters.theme} onChange={(e) => setFilters({ ...filters, theme: e.target.value })}
            className="rounded-lg border border-court-600 bg-court-900 px-2 py-1.5 text-xs text-ink outline-none">
            <option value="">全部具体系列</option>
            {themes.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          {filters.season && (
            <span className="text-[11px] text-slate-500">
              {filters.season} 下共 {themes.length} 个具体系列
            </span>
          )}
        </div>

        {activeTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">已选</span>
            {activeTags.map((t) => (
              <button key={t.k} onClick={t.clear}
                className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] text-accent hover:bg-accent/20">
                {t.label} ✕
              </button>
            ))}
          </div>
        )}
      </div>

      {list.length ? (
        view === "grid" ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {list.map((c) => <CardTile key={c.id} card={c} isNew={isNewCard(c)} />)}
            </div>
            <LoadMoreBar loaded={list.length} total={sorted.length} onMore={() => setShown((n) => n + PAGE)} />
          </>
        ) : (
          <>
          <div className="overflow-x-auto rounded-xl border border-court-600">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="bg-court-800 text-left text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="sticky left-0 z-10 bg-court-800 px-3 py-2">卡</th>
                  <th className="px-2 py-2">位置</th>
                  <th className="px-2 py-2">球队</th>
                  <th className="px-2 py-2">系列 / 出卡</th>
                  <th className="px-2 py-2 text-right">三分</th>
                  <th className="px-2 py-2 text-right">运球</th>
                  <th className="px-2 py-2 text-right">速度</th>
                  <th className="px-2 py-2 text-right">外防</th>
                  <th className="px-2 py-2 text-right">内防</th>
                  <th className="px-2 py-2 text-right">攻板</th>
                  <th className="px-2 py-2 text-right">徽章</th>
                  <th className="px-2 py-2 text-right">价格</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => {
                  const rar = rarity(c.overall);
                  const p = priceOf(c);
                  const cell = (k: string) => attrNum(c, k) ?? "-";
                  return (
                    <tr key={c.id} className="border-t border-court-700/60 bg-court-900/40 hover:bg-court-800/60">
                      <td className="sticky left-0 z-10 bg-court-900 px-3 py-2">
                        <LinkRow id={c.id} ovr={c.overall} name={c.name} rar={rar.text} />
                      </td>
                      <td className="px-2 py-2 text-xs text-slate-300">{positionsOf(c).join("/")}</td>
                      <td className="px-2 py-2 text-xs text-slate-400">{c.team ?? "-"}</td>
                      <td className="px-2 py-2 text-xs text-slate-400">
                        {c.theme ?? c.collection ?? "-"}
                        {c.release_date && (
                          <span className={`ml-1 text-[10px] ${isNewCard(c) ? "text-accent" : "text-slate-600"}`}>
                            {isNewCard(c) ? "新卡 " : ""}{c.release_date.slice(5)}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right text-xs">{cell("shot_3pt")}</td>
                      <td className="px-2 py-2 text-right text-xs">{cell("ball_handle")}</td>
                      <td className="px-2 py-2 text-right text-xs">{cell("speed")}</td>
                      <td className="px-2 py-2 text-right text-xs">{cell("perimeter_defense")}</td>
                      <td className="px-2 py-2 text-right text-xs">{cell("interior_defense")}</td>
                      <td className="px-2 py-2 text-right text-xs">{cell("offensive_rebound")}</td>
                      <td className="px-2 py-2 text-right text-xs">{c.badge_count ?? 0}</td>
                      <td className="px-2 py-2 text-right font-mono text-xs text-gain">{p != null ? fmtMt(p) : "-"}</td>
                      <td className="px-2 py-2 text-right">
                        <Link href={`/compare/?ids=${c.id}`} className="text-[11px] text-slate-500 hover:text-accent">对比</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <LoadMoreBar loaded={list.length} total={sorted.length} onMore={() => setShown((n) => n + PAGE)} />
          </>
        )
      ) : (
        <p className="py-10 text-sm text-slate-500">没有匹配的卡片</p>
      )}

      {showTop && (
        <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="回到顶部"
          className="fixed bottom-6 right-6 z-40 rounded-full border border-court-600 bg-court-800/95 px-3.5 py-2.5 text-xs text-accent shadow-lg shadow-black/40 backdrop-blur transition hover:border-accent/60">
          ↑ 顶部
        </button>
      )}
    </div>
  );
}

function LinkRow({ id, ovr, name, rar }: { id: number; ovr: number | null; name: string; rar: string }) {
  return (
    <Link href={`/player/${id}/`} className="group flex items-center gap-1.5">
      <span className={`font-black ${rar}`}>{ovr ?? "-"}</span>
      <span className="text-slate-100 group-hover:text-accent">{name}</span>
    </Link>
  );
}

/** 分页条：已加载 / 总数 / 进度条 / 加载更多 / 回到顶部 */
function LoadMoreBar({ loaded, total, onMore }: { loaded: number; total: number; onMore: () => void }) {
  if (!total) return null;
  const pct = Math.min(100, Math.round((loaded / total) * 100));
  const rest = Math.max(total - loaded, 0);
  return (
    <div className="rounded-xl border border-court-600 bg-court-800 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="text-slate-400">
          已加载 <span className="font-mono text-sm text-ink">{loaded}</span> / {total} 张
        </span>
        <span className="text-slate-500">剩余 {rest} 张</span>
        <span className="ml-auto font-mono text-slate-500">{pct}%</span>
        <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className="rounded-md border border-court-600 px-2 py-1 text-slate-400 transition hover:border-accent/60 hover:text-accent">
          ↑ 回到顶部
        </button>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-court-700">
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
      {rest > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button onClick={onMore}
            className="rounded-lg border border-court-600 px-4 py-2 text-sm text-accent transition-colors hover:border-accent/60 hover:bg-accent/10">
            加载更多（剩余 {rest} 张）
          </button>
          <span className="text-[11px] text-slate-500">每次加载 {PAGE} 张，排序或筛选变化会重置分页</span>
        </div>
      )}
    </div>
  );
}
