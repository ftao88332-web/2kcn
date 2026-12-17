"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUp, LayoutGrid, Star, Table2 } from "lucide-react";
import { PLATFORMS, fmtNum, priceOfId, type IndexCard } from "@/lib/core";
import { usePrices } from "@/lib/use-prices";
import { rarity } from "@/lib/i18n";
import { useFavorites } from "@/lib/use-favorites";
import { CARDS, stat, positionsOf, type QueryCard } from "@/lib/services/cards";
import {
  applyCardFilters, buildFilterOptions, emptyFilters, toInt,
  type CardFilters,
} from "@/lib/cards-query";
import { PageHeader } from "@/components/layout/page-container";
import PlayerCard from "@/components/player-card";
import PlayerFilters from "@/components/player-filters";
import DataTable, { type Column } from "@/components/data-table";
import { EmptyState } from "@/components/states";
import { SeriesTag } from "@/components/series-icon";
const ALL = CARDS as QueryCard[];
const PAGE = 60;

const DEFAULT_SORT = "release_date";
const NEW_DAYS = 7;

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

const QUICK_SORTS: { key: string; label: string; desc: boolean; price?: boolean }[] = [
  { key: "release_date", label: "最新出卡", desc: true },
  { key: "overall", label: "总评最高", desc: true },
  { key: "shot_3pt", label: "三分最高", desc: true },
  { key: "badge_count", label: "徽章最多", desc: true },
  { key: "price", label: "价格最高", desc: true, price: true },
  { key: "price", label: "价格最低", desc: false, price: true },
  { key: "speed_with_ball", label: "持球最快", desc: true },
];

type Basis = "co" | "pc" | "a";

const attrNum = (c: IndexCard, key: string) => stat(c as QueryCard, key);

export default function PlayersPage() {
  const { doc } = usePrices();
  const { has: isFav } = useFavorites();
  const [onlyFav, setOnlyFav] = useState(false);
  const [filters, setFilters] = useState<CardFilters>(emptyFilters);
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

  // 首帧读 URL 还原筛选（兼容旧的 theme / coll 参数）
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    setFilters({
      q: sp.get("q") ?? "",
      pos: (sp.get("pos") ?? "").split(",").filter(Boolean),
      tier: (sp.get("tier") ?? "").split(",").filter(Boolean).map(Number).filter((n) => Number.isFinite(n)),
      season: sp.get("season") ?? sp.get("coll") ?? "",
      series: sp.get("series") ?? sp.get("theme") ?? "",
      team: sp.get("team") ?? "",
      minOvr: toInt(sp.get("minOvr") ?? ""),
      maxOvr: toInt(sp.get("maxOvr") ?? ""),
      minBadges: toInt(sp.get("minBadges") ?? ""),
    });
    const sk = sp.get("sort");
    if (sk && SORTS.some((s) => s.key === sk)) setSortKey(sk);
    if (sp.get("desc")) setSortDesc(sp.get("desc") !== "0");
    const bs = sp.get("basis");
    if (bs === "co" || bs === "pc" || bs === "a") setBasis(bs);
    if (sp.get("view") === "table") setView("table");
    setOnlyFav(sp.get("fav") === "1");
    setReady(true);
  }, []);

  // 筛选写回 URL（不新增历史记录）
  useEffect(() => {
    if (!ready) return;
    const sp = new URLSearchParams();
    if (filters.q.trim()) sp.set("q", filters.q.trim());
    if (filters.pos.length) sp.set("pos", filters.pos.join(","));
    if (filters.tier.length) sp.set("tier", filters.tier.join(","));
    if (filters.season) sp.set("season", filters.season);
    if (filters.series) sp.set("series", filters.series);
    if (filters.team) sp.set("team", filters.team);
    if (filters.minOvr != null) sp.set("minOvr", String(filters.minOvr));
    if (filters.maxOvr != null) sp.set("maxOvr", String(filters.maxOvr));
    if (filters.minBadges != null) sp.set("minBadges", String(filters.minBadges));
    if (sortKey !== DEFAULT_SORT) sp.set("sort", sortKey);
    if (!sortDesc) sp.set("desc", "0");
    if (basis !== "a") sp.set("basis", basis);
    if (view === "table") sp.set("view", "table");
    if (onlyFav) sp.set("fav", "1");
    const qs = sp.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [ready, filters, sortKey, sortDesc, basis, view, onlyFav]);

  const favSet = useMemo(() => {
    // 只在「只看收藏」时参与过滤，避免每次收藏都重算全库
    if (!onlyFav) return null;
    const s = new Set<number>();
    for (const c of ALL) if (isFav(c.id)) s.add(c.id);
    return s;
  }, [onlyFav, isFav]);

  const filtered = useMemo(
    () => applyCardFilters(ALL, filters, favSet),
    [filters, favSet]
  );

  const options = useMemo(() => buildFilterOptions(ALL, filters), [filters]);

  const priceOf = useCallback((c: IndexCard) => priceOfId(doc, c.id, basis), [doc, basis]);

  const sorted = useMemo(() => {
    const arr = filtered.slice();
    const dir = sortDesc ? -1 : 1;
    const num = (c: QueryCard): number => {
      if (sortKey === "price") return priceOf(c) ?? -1;
      if (sortKey === "overall") return c.overall ?? -1;
      if (sortKey === "badge_count") return c.badge_count ?? -1;
      if (sortKey === "height_cm") return c.height_cm ?? -1;
      if (sortKey === "release_date") {
        const d = c.release_date ?? c.released_at;
        return d ? Date.parse(d) : -1;
      }
      if (sortKey === "released_at") return c.released_at ? Date.parse(c.released_at) : -1;
      return attrNum(c, sortKey) ?? -1;
    };
    arr.sort((a, b) => {
      const va = num(a);
      const vb = num(b);
      const tie = (x: QueryCard, y: QueryCard) => (y.overall ?? 0) - (x.overall ?? 0) || y.id - x.id;
      if (va === -1 && vb === -1) return tie(a, b);
      if (va === -1) return 1;
      if (vb === -1) return -1;
      return (va - vb) * dir || tie(a, b);
    });
    return arr;
  }, [filtered, sortKey, sortDesc, priceOf]);

  useEffect(() => setShown(PAGE), [filters, sortKey, sortDesc, basis, view, onlyFav]);
  const list = sorted.slice(0, shown);

  // 「新卡」在挂载后计算，避免静态导出与服务端日期不一致
  const [today, setToday] = useState("");
  useEffect(() => setToday(new Date().toISOString().slice(0, 10)), []);
  const newCutoff = useMemo(() => {
    if (!today) return "";
    const t = new Date(`${today}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() - NEW_DAYS);
    return t.toISOString().slice(0, 10);
  }, [today]);
  const isNewCard = (c: QueryCard) => Boolean(newCutoff && c.release_date && c.release_date >= newCutoff);

  const columns: Column<QueryCard>[] = [
    {
      key: "card", label: "球员卡", width: "240px",
      sortValue: (c) => c.overall ?? null,
      render: (c) => <CardCell card={c} />,
    },
    {
      key: "tier", label: "品质", width: "96px",
      sortValue: (c) => c.tier ?? null,
      render: (c) => (c.tier != null ? <SeriesTag tier={c.tier} /> : <span className="text-slate-600">—</span>),
    },
    { key: "position", label: "位置", width: "84px", render: (c) => <span className="text-xs text-muted">{positionsOf(c).join("/") || "—"}</span> },
    { key: "team", label: "球队", width: "120px", render: (c) => <span className="block max-w-[110px] truncate text-xs text-muted">{c.team ?? "—"}</span> },
    {
      key: "series", label: "赛季 / 系列", width: "180px",
      sortValue: (c) => c.collection ?? "",
      render: (c) => (
        <span className="block max-w-[170px] truncate text-[11px] text-muted">
          {c.collection ?? "—"}
          {c.theme && c.theme !== c.collection ? <span className="text-slate-500"> · {c.theme}</span> : null}
        </span>
      ),
    },
    {
      key: "release_date", label: "出卡", width: "96px",
      sortValue: (c) => (c.release_date ? Date.parse(c.release_date) : c.released_at ? Date.parse(c.released_at) : null),
      render: (c) => (
        <span className={`text-[11px] ${isNewCard(c) ? "text-accent" : "text-slate-500"}`}>
          {isNewCard(c) ? "新卡 · " : ""}{c.release_date?.slice(5) ?? c.released_at?.slice(5) ?? "—"}
        </span>
      ),
    },
    ...([
      ["shot_3pt", "三分"],
      ["ball_handle", "运球"],
      ["speed", "速度"],
      ["perimeter_defense", "外防"],
      ["interior_defense", "内防"],
    ] as const).map(([key, label]) => ({
      key, label, align: "right" as const, width: "68px",
      sortValue: (c: QueryCard) => attrNum(c, key) ?? null,
      render: (c: QueryCard) => <span className="font-mono text-xs">{attrNum(c, key) ?? "-"}</span>,
    })),
    {
      key: "badge_count", label: "徽章", align: "right", width: "76px",
      sortValue: (c) => c.badge_count ?? null,
      render: (c) => <BadgeCell card={c} />,
    },
    {
      key: "price", label: basis === "pc" ? "PC 价" : basis === "co" ? "主机价" : "综合价",
      align: "right", width: "100px",
      sortValue: (c) => priceOf(c),
      render: (c) => {
        const p = priceOf(c);
        return <span className={`font-mono text-xs ${p != null ? "text-gain" : "text-slate-600"}`}>{p != null ? fmtNum(p) : "—"}</span>;
      },
    },
    {
      key: "ops", label: "", align: "right", width: "92px",
      render: (c) => (
        <span className="flex items-center justify-end gap-2">
          <Link href={`/player/${c.id}/`} className="text-[11px] text-slate-500 hover:text-accent">详情</Link>
          <Link href={`/compare/?ids=${c.id}`} className="text-[11px] text-slate-500 hover:text-accent">对比</Link>
        </span>
      ),
    },
  ];

  return (
    <div className="sk-page">
      <PageHeader
        eyebrow="PLAYER CARDS"
        title="球员卡库"
        description="按品质、赛季、系列、球队、位置与属性区间检索；卡片上同时给出五档徽章与主机 / PC 两个价格池。"
        meta={
          <>
            <span>共 {ALL.length} 张卡</span>
            <span>·</span>
            <span>筛选出 {filtered.length} 张</span>
            {doc?.ts && (
              <>
                <span>·</span>
                <span>行情快照 {new Date(doc.ts).toLocaleString("zh-CN", { hour12: false })}</span>
              </>
            )}
          </>
        }
        actions={
          <>
            <button type="button" onClick={() => setOnlyFav((v) => !v)} data-on={onlyFav} className="sk-chip" title="只看收藏">
              <Star size={12} className={onlyFav ? "fill-amber-300 text-amber-300" : ""} />
              收藏
            </button>
            <div className="sk-segment" role="group" aria-label="视图切换">
              <button type="button" data-on={view === "grid"} onClick={() => setView("grid")}>
                <LayoutGrid size={12} /> 卡片
              </button>
              <button type="button" data-on={view === "table"} onClick={() => setView("table")}>
                <Table2 size={12} /> 表格
              </button>
            </div>
          </>
        }
      />

      <PlayerFilters
        filters={filters}
        options={options}
        total={ALL.length}
        matched={filtered.length}
        onChange={setFilters}
        extra={
          <select
            className="sk-select"
            value={basis}
            onChange={(e) => setBasis(e.target.value as Basis)}
            aria-label="价格基准"
          >
            <option value="a">综合价</option>
            {PLATFORMS.map((p) => (
              <option key={p.key} value={p.key}>{p.label}价</option>
            ))}
          </select>
        }
      />

      {/* 排序 */}
      <section className="sk-panel-flat flex flex-wrap items-center gap-1.5 px-3 py-2.5">
        <span className="mr-1 text-[11px] text-muted">排序</span>
        {QUICK_SORTS.map((s) => {
          const on = sortKey === s.key && sortDesc === s.desc;
          return (
            <button
              key={`${s.key}-${s.desc}`}
              type="button"
              data-on={on}
              onClick={() => { setSortKey(s.key); setSortDesc(s.desc); }}
              className="sk-chip"
            >
              {s.price ? `${basis === "a" ? "综合价" : basis === "co" ? "主机价" : "PC 价"}${s.desc ? "最高" : "最低"}` : s.label}
            </button>
          );
        })}
        <select
          aria-label="更多排序"
          value={QUICK_SORTS.some((s) => s.key === sortKey && s.desc === sortDesc) ? "" : sortKey}
          onChange={(e) => { if (e.target.value) setSortKey(e.target.value); }}
          className="sk-select"
        >
          <option value="">更多排序…</option>
          {SORTS.filter((s) => !QUICK_SORTS.some((q) => q.key === s.key)).map((s) => (
            <option key={s.key} value={s.key}>按 {s.label}</option>
          ))}
        </select>
        <button type="button" onClick={() => setSortDesc((d) => !d)} className="sk-btn sk-btn-sm">
          {sortDesc ? "↓ 降序" : "↑ 升序"}
        </button>
      </section>

      {list.length === 0 ? (
        <EmptyState
          title="没有匹配的卡片"
          description="换一个关键词，或减少筛选条件再试。"
          action={
            <button type="button" className="sk-btn sk-btn-sm" onClick={() => setFilters(emptyFilters())}>
              清空全部条件
            </button>
          }
        />
      ) : view === "grid" ? (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {list.map((c) => <PlayerCard key={c.id} card={c} isNew={isNewCard(c)} />)}
          </div>
          <LoadMoreBar loaded={list.length} total={sorted.length} onMore={() => setShown((n) => n + PAGE)} />
        </>
      ) : (
        <DataTable
          rows={sorted}
          columns={columns}
          rowKey={(c) => c.id}
          minWidth={1180}
          pageSize={60}
          sortKey={sortKey}
          sortDir={sortDesc ? "desc" : "asc"}
          onSort={(key, dir) => { setSortKey(key); setSortDesc(dir === "desc"); }}
          empty={<EmptyState title="没有匹配的卡片" description="换一个关键词，或减少筛选条件再试。" />}
        />
      )}

      {showTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="回到顶部"
          className="fixed bottom-5 right-5 z-30 inline-flex items-center gap-1 rounded-full border border-court-600 bg-court-800/95 px-3 py-2 text-[11px] text-accent shadow-pop backdrop-blur transition hover:border-accent/60"
        >
          <ArrowUp size={13} /> 顶部
        </button>
      )}
    </div>
  );
}

function CardCell({ card }: { card: QueryCard }) {
  const rar = rarity(card.overall);
  return (
    <Link href={`/player/${card.id}/`} className="group flex items-center gap-2">
      <span className="grid h-10 w-8 shrink-0 place-items-center overflow-hidden rounded border border-court-600 bg-court-900">
        {card.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`${process.env.NEXT_PUBLIC_BASE_PATH || ""}${card.image}`} alt="" loading="lazy" className="h-full w-full object-cover object-top" />
        ) : (
          <span className="text-[9px] text-slate-600">无图</span>
        )}
      </span>
      <span className="min-w-0">
        <span className="flex items-baseline gap-1.5">
          <b className={`font-mono text-sm font-black ${rar.text}`}>{card.overall ?? "-"}</b>
          <span className="truncate text-[13px] text-ink group-hover:text-accent">{card.name}</span>
        </span>
        <span className="block truncate text-[10px] text-slate-500">{card.version ?? ""}{card.has_evo ? " · 可进化" : ""}{card.has_duo ? " · 双人组" : ""}</span>
      </span>
    </Link>
  );
}

function BadgeCell({ card }: { card: QueryCard }) {
  const t = card.badge_tiers as Record<string, number> | null;
  if (!t) return <span className="font-mono text-xs text-muted">{card.badge_count ?? "—"}</span>;
  return (
    <span className="inline-flex items-center gap-1 font-mono text-[10px]" title={`铜${t["1"] ?? 0} 银${t["2"] ?? 0} 金${t["3"] ?? 0} 名人堂${t["4"] ?? 0} 传奇${t["5"] ?? 0}`}>
      <b className="text-xs text-ink">{card.badge_count ?? 0}</b>
      <span className="text-[#B77945]">{t["1"] ?? 0}</span>
      <span className="text-[#BFC7D1]">{t["2"] ?? 0}</span>
      <span className="text-[#EABF53]">{t["3"] ?? 0}</span>
      <span className="text-[#A78BFA]">{t["4"] ?? 0}</span>
      <span className="text-[#F59E0B]">{t["5"] ?? 0}</span>
    </span>
  );
}

/** 加载更多：已加载 / 总数 / 进度 / 回到顶部 */
function LoadMoreBar({ loaded, total, onMore }: { loaded: number; total: number; onMore: () => void }) {
  if (!total) return null;
  const pct = Math.min(100, Math.round((loaded / total) * 100));
  const rest = Math.max(total - loaded, 0);
  return (
    <div className="sk-panel-flat p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="text-muted">
          已加载 <b className="font-mono text-sm text-ink">{loaded}</b> / {total} 张
        </span>
        <span className="text-slate-500">剩余 {rest} 张</span>
        <span className="ml-auto font-mono text-slate-500">{pct}%</span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-court-700">
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
      {rest > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onMore} className="sk-btn border-accent/40 text-accent hover:bg-accent/10">
            加载更多（剩余 {rest} 张）
          </button>
          <span className="text-[11px] text-slate-500">每次加载 {PAGE} 张，筛选或排序变化会重置分页</span>
        </div>
      )}
    </div>
  );
}
