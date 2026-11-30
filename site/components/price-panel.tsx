"use client";

import { useState } from "react";
import { PLATFORMS, PriceEntry, fmtMt, fmtNum, relativeBy } from "@/lib/core";
import { useHist, useLive, usePrices } from "@/lib/use-prices";

const platName = (p?: string) => (p === "pc" ? "PC" : "主机");

/** 1 天 / 7 天走自建历史（真实时间戳）；2KDB 是官方采样点（无时间戳，约 7 小时） */
const WINDOWS = [
  { key: "1d", label: "1 天" },
  { key: "7d", label: "7 天" },
  { key: "src", label: "2KDB" },
] as const;

type WinKey = (typeof WINDOWS)[number]["key"];

const COLOR: Record<"co" | "pc", string> = { co: "#22C55E", pc: "#38BDF8" };

/** 涨跌：首点 → 末点 百分比 */
function change(pts: number[]): { pct: number; up: boolean } | null {
  const arr = pts.filter((v) => v != null);
  if (arr.length < 2) return null;
  const first = arr[0], last = arr[arr.length - 1];
  if (first <= 0) return null;
  const pct = ((last - first) / first) * 100;
  return { pct, up: pct >= 0 };
}

/** 折线：按自身 min~max 归一，避免小波动拉成直线 */
function Spark({ pts, color }: { pts: number[]; color: string }) {
  if (pts.length < 2) return null;
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = hi - lo || 1;
  const d = pts
    .map((v, i) => {
      const x = (i / (pts.length - 1)) * 100;
      const y = 96 - ((v - lo) / span) * 92;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="mt-2 h-14 w-full">
      <polyline points={d} fill="none" stroke={color} strokeWidth={1.1}
        vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  );
}

/** 徽章角标：拍卖里这张卡带了多少枚额外徽章 */
function BadgeTag({ n }: { n?: number | null }) {
  if (n == null) return <span className="text-[11px] text-slate-600">—</span>;
  if (n <= 0) return <span className="text-[11px] text-slate-500">未加</span>;
  return (
    <span className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-300">
      +{n}
    </span>
  );
}

export default function PricePanel({ cardId }: { cardId: number | string }) {
  const { doc, loading } = usePrices();
  const { doc: live } = useLive();
  const { doc: hist } = useHist();
  const entry: PriceEntry | undefined = doc?.cards?.[String(cardId)];
  const [win, setWin] = useState<WinKey>("1d");

  if (loading) return <div className="h-28 animate-pulse rounded-lg bg-court-700/60" />;
  if (!entry || (entry.co == null && entry.pc == null && entry.a == null)) {
    return (
      <div>
        <p className="text-lg font-bold text-ink">暂无公开成交</p>
        <p className="mt-1 text-xs text-muted">该卡不可交易或近期无成交记录。</p>
      </div>
    );
  }

  const liveCard = live?.cards?.[String(cardId)];
  const histEntry = hist?.cards?.[String(cardId)];
  const counts = { co: entry.cos, pc: entry.pcs };
  const updated = liveCard?.u ?? entry.u;

  const series = (key: "co" | "pc"): number[] => {
    if (win === "src") return (key === "co" ? entry.tr : entry.tp) ?? [];
    const pts = (key === "co" ? histEntry?.co : histEntry?.pc) ?? [];
    if (win === "7d") {
      const p7 = (key === "co" ? histEntry?.co7 : histEntry?.pc7) ?? [];
      return p7.map((p) => p[1]);
    }
    return pts.map((p) => p[1]);
  };

  const newest = (key: "co" | "pc"): number | null =>
    (liveCard?.[key] as number | null | undefined) ?? entry[key] ?? null;

  const hasHist = !!histEntry && ((histEntry.co?.length ?? 0) > 1 || (histEntry.pc?.length ?? 0) > 1);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted">区间</span>
        {WINDOWS.map((w) => (
          <button key={w.key} onClick={() => setWin(w.key)}
            className={`rounded-md border px-2 py-0.5 ${win === w.key ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400"}`}>
            {w.label}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-slate-500">行情 1 分钟一次 · 更新于 {relativeBy(updated)}</span>
      </div>

      {(win === "1d" || win === "7d") && !hasHist && (
        <p className="mb-2 rounded-md border border-court-600 bg-court-900/60 px-2.5 py-1.5 text-[11px] text-slate-400">
          这张卡不在 1 分钟采样名单（只覆盖实时活跃卡），暂无真实区间点位，可切到「2KDB」看官方采样。
        </p>
      )}

      {/* 两个价格池并列：主机 / PC */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        {PLATFORMS.map((p) => {
          const key = p.key;
          const price = newest(key);
          const n = counts[key];
          const pts = series(key);
          const chg = change(pts);
          return (
            <div key={key} className="rounded-lg border border-court-600 bg-court-900/50 p-3">
              <div className="flex items-baseline justify-between">
                <p className="text-xs font-bold text-ink">
                  {p.label}
                  <span className="ml-1.5 text-[10px] font-normal text-muted">{p.hint}</span>
                </p>
                <p className="text-[10px] text-muted">{n == null ? "笔数未知" : `${fmtNum(n)} 笔`}</p>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <p className="text-2xl font-black tracking-tight" style={{ color: COLOR[key] }}>{fmtMt(price)}</p>
                {chg && (
                  <span className={`text-xs font-bold ${chg.up ? "text-gain" : "text-rose-400"}`}>
                    {chg.up ? "▲" : "▼"} {Math.abs(chg.pct).toFixed(1)}%
                  </span>
                )}
              </div>
              {pts.length > 1 ? (
                <Spark pts={pts} color={COLOR[key]} />
              ) : (
                <div className="mt-2 grid h-14 place-items-center rounded bg-court-800/60 text-[11px] text-slate-500">
                  该区间暂无点位
                </div>
              )}
              {win === "src" && (
                <p className="mt-1 text-[10px] text-slate-500">2KDB 官方采样 · {pts.length} 点 · 无时间戳</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[11px] text-muted">
        <span>两池综合 <b className="text-ink/90">{fmtMt(entry.a)}</b></span>
        <span>·</span>
        <span>{fmtNum(entry.s)} 笔成交</span>
        <span>·</span>
        <span>更新于 {relativeBy(updated)}</span>
      </div>

      {/* 成交记录表：徽章列 = 这张卡当时加了多少枚徽章 */}
      {entry.sales.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-court-600 text-left text-[10px] uppercase tracking-wider text-muted">
              <th className="py-2 font-medium">成交价</th>
              <th className="py-2 text-right font-medium">徽章</th>
              <th className="py-2 text-right font-medium">一口价</th>
              <th className="py-2 text-right font-medium">端</th>
              <th className="py-2 text-right font-medium">时间</th>
            </tr>
          </thead>
          <tbody className="text-[13px]">
            {entry.sales.slice(0, 6).map((s, i) => (
              <tr key={i} className="border-b border-court-600/50 transition-colors even:bg-court-700/30 hover:bg-court-700/60">
                <td className="py-2 font-medium text-gain">{s.b.toLocaleString("en-US")}</td>
                <td className="py-2 text-right"><BadgeTag n={s.bd} /></td>
                <td className="py-2 text-right text-muted">{s.o ? s.o.toLocaleString("en-US") : "-"}</td>
                <td className="py-2 text-right text-[11px] text-muted">{platName(s.p)}</td>
                <td className="py-2 text-right text-muted">{relativeBy(s.t)}<span className="ml-1.5 text-[10px] opacity-70">{s.t.slice(11)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
