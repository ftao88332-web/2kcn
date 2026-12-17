"use client";

import { RotateCcw, SlidersHorizontal } from "lucide-react";
import SeriesIcon from "@/components/series-icon";
import PlayerSearch from "@/components/player-search";
import { TIER_CN } from "@/lib/i18n";
import { filterTags, toInt, type CardFilters, type FilterOptions } from "@/lib/cards-query";

/** 统一筛选器：品质 / 赛季 / 系列 / 球队 / 位置 / OVR / 徽章数。
 *  所有选项由真实卡片数据生成（传进来的 options），不写死任何列表。 */
export default function PlayerFilters({
  filters,
  options,
  total,
  matched,
  onChange,
  extra,
}: {
  filters: CardFilters;
  options: FilterOptions;
  total: number;
  matched: number;
  onChange: (next: CardFilters) => void;
  extra?: React.ReactNode;
}) {
  const set = (patch: Partial<CardFilters>) => onChange({ ...filters, ...patch });
  const tags = filterTags(filters, onChange, (t) => TIER_CN[t] ?? `T${t}`);
  const resetAll = () => onChange({ ...filters, ...emptyish() });

  return (
    <section className="sk-panel sk-panel-pad space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <PlayerSearch
          value={filters.q}
          onChange={(v) => set({ q: v })}
          placeholder="搜索球员 / 球队 / 系列"
          className="min-w-0 flex-1 basis-full sm:basis-64"
        />
        {extra}
        <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
          <span>
            筛选出 <b className="font-mono text-sm text-ink">{matched}</b> / {total} 张
          </span>
          <button type="button" onClick={resetAll} className="sk-btn sk-btn-sm">
            <RotateCcw size={12} /> 重置
          </button>
        </div>
      </div>

      {/* 品质 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 inline-flex items-center gap-1 text-[11px] text-muted">
          <SlidersHorizontal size={12} /> 品质
        </span>
        {options.tiers.map((t) => {
          const on = filters.tier.includes(t.value);
          return (
            <button
              key={t.value}
              type="button"
              data-on={on}
              onClick={() => set({ tier: on ? filters.tier.filter((x) => x !== t.value) : [...filters.tier, t.value] })}
              className="sk-chip"
              title={`${TIER_CN[t.value] ?? `tier ${t.value}`} · ${t.count} 张`}
            >
              <SeriesIcon tier={t.value} size={14} />
              <span>{TIER_CN[t.value] ?? `T${t.value}`}</span>
              <span className={`font-mono text-[10px] ${on ? "text-accent/80" : "text-slate-500"}`}>{t.count}</span>
            </button>
          );
        })}
      </div>

      {/* 位置 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-muted">位置</span>
        {options.positions.map((p) => {
          const on = filters.pos.includes(p.value);
          return (
            <button
              key={p.value}
              type="button"
              data-on={on}
              onClick={() => set({ pos: on ? filters.pos.filter((x) => x !== p.value) : [...filters.pos, p.value] })}
              className="sk-chip"
              title={`${p.value} · ${p.count} 张`}
            >
              {p.value}
              <span className={`font-mono text-[10px] ${on ? "text-accent/80" : "text-slate-500"}`}>{p.count}</span>
            </button>
          );
        })}
      </div>

      {/* 赛季 / 系列 / 球队 / OVR / 徽章 */}
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="flex min-w-[150px] flex-col gap-1">
          <span className="text-[10px] text-muted">赛季 / 集合</span>
          <select className="sk-select" value={filters.season}
            onChange={(e) => set({ season: e.target.value, series: "" })}>
            <option value="">全部赛季（{options.seasons.length}）</option>
            {options.seasons.map((s) => (
              <option key={s.value} value={s.value}>{s.value}（{s.count}）</option>
            ))}
          </select>
        </label>

        <label className="flex min-w-[150px] flex-col gap-1">
          <span className="text-[10px] text-muted">系列</span>
          <select className="sk-select" value={filters.series} onChange={(e) => set({ series: e.target.value })}>
            <option value="">全部系列（{options.series.length}）</option>
            {options.series.map((s) => (
              <option key={s.value} value={s.value}>{s.value}（{s.count}）</option>
            ))}
          </select>
        </label>

        <label className="flex min-w-[130px] flex-col gap-1">
          <span className="text-[10px] text-muted">球队</span>
          <select className="sk-select" value={filters.team} onChange={(e) => set({ team: e.target.value })}>
            <option value="">全部球队</option>
            {options.teams.map((t) => (
              <option key={t.value} value={t.value}>{t.value}</option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-[10px] text-muted">
            OVR 区间（{options.ovrRange[0]}–{options.ovrRange[1]}）
          </span>
          <div className="flex items-center gap-1">
            <input
              inputMode="numeric"
              className="sk-input w-[62px] px-2 py-1.5 text-center text-xs"
              placeholder="最低"
              value={filters.minOvr ?? ""}
              onChange={(e) => set({ minOvr: toInt(e.target.value) })}
            />
            <span className="text-slate-600">–</span>
            <input
              inputMode="numeric"
              className="sk-input w-[62px] px-2 py-1.5 text-center text-xs"
              placeholder="最高"
              value={filters.maxOvr ?? ""}
              onChange={(e) => set({ maxOvr: toInt(e.target.value) })}
            />
          </div>
        </div>

        <label className="flex w-[110px] flex-col gap-1">
          <span className="text-[10px] text-muted">徽章 ≥（上限 {options.badgeMax}）</span>
          <input
            inputMode="numeric"
            className="sk-input px-2 py-1.5 text-center text-xs"
            placeholder="数量"
            value={filters.minBadges ?? ""}
            onChange={(e) => set({ minBadges: toInt(e.target.value) })}
          />
        </label>
      </div>

      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-court-600/70 pt-2.5">
          <span className="text-[11px] text-muted">已选</span>
          {tags.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={t.clear}
              className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] text-accent transition hover:bg-accent/20"
            >
              {t.label}
              <span aria-hidden className="text-[10px] opacity-70">✕</span>
            </button>
          ))}
          <button type="button" onClick={resetAll} className="ml-1 text-[11px] text-slate-500 hover:text-danger">
            全部清除
          </button>
        </div>
      )}
    </section>
  );
}

const emptyish = (): CardFilters => ({
  q: "",
  pos: [],
  tier: [],
  season: "",
  series: "",
  team: "",
  minOvr: null,
  maxOvr: null,
  minBadges: null,
});
