"use client";

/** 成交历史工具条：平台（主机/PC）× 时间窗（24h/7d），
 *  右侧只展示「成交库同步时间」，不冒充这张卡的最近成交。 */

import { soldAtText } from "@/components/player/sold-time-label";
import { StaleDataState } from "@/components/states";

export type Plat = "consoles" | "pc";
export type Win = "24h" | "7d";

export const PLAT_TABS: { key: Plat; label: string }[] = [
  { key: "consoles", label: "主机端" },
  { key: "pc", label: "PC 端" },
];

export const WINDOWS: { key: Win; label: string; hours: number }[] = [
  { key: "24h", label: "近 24 小时", hours: 24 },
  { key: "7d", label: "近 7 天", hours: 24 * 7 },
];

/** 成交库同步超过 60 分钟算陈旧（采集器 15 分钟一轮） */
export const SYNC_STALE_MS = 60 * 60_000;

export default function HistoryToolbar({
  plat, win, onPlat, onWin, syncAt, syncStale,
}: {
  plat: Plat;
  win: Win;
  onPlat: (p: Plat) => void;
  onWin: (w: Win) => void;
  syncAt: number | null;
  syncStale: boolean;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="sk-segment" role="tablist" aria-label="成交平台">
          {PLAT_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={plat === t.key}
              data-on={plat === t.key}
              onClick={() => onPlat(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="sk-segment" role="tablist" aria-label="时间范围">
          {WINDOWS.map((w) => (
            <button
              key={w.key}
              type="button"
              role="tab"
              aria-selected={win === w.key}
              data-on={win === w.key}
              onClick={() => onWin(w.key)}
            >
              {w.label}
            </button>
          ))}
        </div>

        <span className="ml-auto text-[11px] text-slate-500">
          {syncAt ? <>成交库同步 {soldAtText(syncAt)}</> : "成交库同步时间未知"}
        </span>
      </div>

      {syncStale && (
        <StaleDataState age={syncAt ? soldAtText(syncAt) : undefined}>
          成交库已超过 1 小时没有新入库记录，下面的数据可能不是最新；价格快照与成交同步是两条独立管线。
        </StaleDataState>
      )}
    </div>
  );
}
