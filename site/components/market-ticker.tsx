"use client";

import Link from "next/link";
import { useLive, usePrices } from "@/lib/use-prices";
import { ActiveCard, fmtNum, relativeBy } from "@/lib/core";

/**
 * 首页的「一条市场动态」：把原来的两张市场概览表压成一行。
 * 只列真实成交序（live.active / activePc），没有数据就整条不显示。
 */
export default function MarketTicker() {
  const { doc: live } = useLive();
  const { doc } = usePrices();
  const co = (live?.active ?? doc?.active ?? []) as ActiveCard[];
  const pc = (live?.activePc ?? doc?.activePc ?? []) as ActiveCard[];
  const ts = live?.ts ?? doc?.ts ?? "";

  if (!co.length && !pc.length) return null;

  const picks = [
    { label: "主机", list: co, tone: "text-gain" },
    { label: "PC", list: pc, tone: "text-accent" },
  ];

  return (
    <section className="rounded-xl border border-court-600 bg-court-800/70 px-3 py-2">
      <div className="flex items-center gap-3 overflow-x-auto whitespace-nowrap text-xs">
        <span className="flex shrink-0 items-center gap-1.5 font-bold text-slate-300">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-gain" />
          市场动态
        </span>
        {picks.map(({ label, list, tone }) => {
          const top = list.filter((a) => a.name).sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0)).slice(0, 2);
          if (!top.length) return null;
          return (
            <span key={label} className="flex shrink-0 items-center gap-2 border-l border-court-600 pl-3">
              <span className={`font-bold ${tone}`}>{label}</span>
              {top.map((a) => (
                <span key={`${label}-${a.id ?? a.name}`} className="flex items-center gap-1 text-slate-400">
                  {a.id ? (
                    <Link href={`/player/${a.id}/`} className="text-slate-200 hover:text-accent">
                      {a.name}
                    </Link>
                  ) : (
                    <span className="text-slate-200">{a.name}</span>
                  )}
                  <span className="font-mono">{fmtNum(a.price)}</span>
                  <span className="text-slate-500">· {fmtNum(a.sales)} 笔</span>
                </span>
              ))}
            </span>
          );
        })}
        <Link href="/market/" className="ml-auto shrink-0 text-slate-500 hover:text-accent">
          快照 {relativeBy(ts)} · 行情 →
        </Link>
      </div>
    </section>
  );
}
