"use client";

/** 成交历史指标：4 个核心数字 + 两端汇总 + HOF 对照。
 *  指标按「当前平台 + 当前时间窗」取数，不跨端混算。 */

import { fmtMt, fmtNum } from "@/lib/core";
import { type CardStatsBlock } from "@/lib/history-api";
import SoldTimeLabel from "@/components/player/sold-time-label";

const platName = (p: string) => (p === "pc" ? "PC 端" : "主机端");

export default function HistoryStats({
  stats, otherStats, winLabel, plat,
}: {
  /** 当前端的统计（新接口 platform=both 里的一支，或老接口整体返回的那份） */
  stats: CardStatsBlock | null;
  /** 另一端的统计：接口按 platform 过滤 by_platform，所以另一端要单独取一份 */
  otherStats: CardStatsBlock | null;
  winLabel: string;
  plat: "consoles" | "pc";
}) {
  const otherPlat = plat === "pc" ? "consoles" : "pc";
  const p = stats?.by_platform?.find((x) => x.platform === plat);
  const o = otherStats?.by_platform?.find((x) => x.platform === otherPlat);
  const hof = stats?.hof_compare;
  const hofDelta =
    hof?.with_hof?.avg_price != null && hof?.without_hof?.avg_price
      ? Math.round(((hof.with_hof.avg_price - hof.without_hof.avg_price) / hof.without_hof.avg_price) * 100)
      : null;

  const cards = [
    { label: `${winLabel}成交`, value: fmtNum(p?.sales ?? stats?.total.sales ?? 0) },
    {
      label: "最近成交",
      value: p?.last_sold_at ?? stats?.total.last_sold_at
        ? <SoldTimeLabel ts={p?.last_sold_at ?? stats?.total.last_sold_at} relative={false} />
        : "—",
    },
    { label: "均价", value: p?.avg_price != null ? fmtMt(p.avg_price) : "—" },
    { label: "带徽章成交", value: fmtNum(p?.with_badges ?? 0) },
  ];

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cards.map((s) => (
          <div key={s.label} className="rounded-xl border border-court-600 bg-court-800 px-3 py-2">
            <div className="text-[11px] text-muted">{s.label}</div>
            <div className="mt-0.5 truncate font-mono text-sm text-ink">{s.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        {[
          { platform: plat, name: platName(plat), sales: p?.sales, avg: p?.avg_price, max: p?.max_price },
          // 另一端的 stats 没拿到时不显示，避免把"没取到"写成"没有成交"
          ...(otherStats
            ? [{ platform: otherPlat, name: platName(otherPlat), sales: o?.sales, avg: o?.avg_price, max: o?.max_price }]
            : []),
        ].map((row) => (
          <span key={row.platform}>
            {row.name} {fmtNum(row.sales ?? 0)} 笔 · 均价{" "}
            <b className="text-ink/90">{row.avg != null ? fmtMt(row.avg) : "—"}</b>
            {row.max != null && <> · 最高 {fmtMt(row.max)}</>}
          </span>
        ))}

        {hof && hof.with_hof?.sales ? (
          <span className="text-slate-400">
            HOF 对照：有 {fmtNum(hof.with_hof.sales)} 笔均价 {fmtMt(hof.with_hof.avg_price)}
            {hof.without_hof?.sales ? (
              <>
                ，无 {fmtNum(hof.without_hof.sales)} 笔均价 {fmtMt(hof.without_hof.avg_price)}
                {hofDelta != null && (
                  <b className={hofDelta >= 0 ? "text-gain" : "text-danger"}> · {hofDelta >= 0 ? "+" : ""}{hofDelta}%</b>
                )}
                <span className="text-slate-500">（同卡对照，跨卡不可直接比较）</span>
              </>
            ) : (
              <span className="text-slate-500">；本区间暂无未带 HOF 的同卡成交，比例先不算</span>
            )}
          </span>
        ) : null}
      </div>
    </div>
  );
}
