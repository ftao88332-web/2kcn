"use client";

import { useState } from "react";
import Link from "next/link";
import cardIds from "@/data/card_ids.json";
import { fmtMt, relativeBy, LiveSale } from "@/lib/core";
import { useLive } from "@/lib/use-prices";
import { rarity } from "@/lib/i18n";

const HAS_PAGE = new Set(cardIds as number[]);
const platName = (p?: string) => (p === "pc" ? "PC" : "主机");

/** 最近拍卖成交：bd > 0 = 这张卡额外加过徽章（数字为枚数） */
export default function RecentSales({ limit = 20 }: { limit?: number }) {
  const { doc, loading } = useLive();
  const [onlyBadge, setOnlyBadge] = useState(false);

  const rows = (doc?.recent ?? []).filter((r) => (onlyBadge ? (r.bd ?? 0) > 0 : true)).slice(0, limit);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-sm font-bold text-ink">最近拍卖成交</h2>
        <span className="text-[11px] text-muted">成交时卡上加了多少枚徽章</span>
        <button onClick={() => setOnlyBadge((v) => !v)}
          className={`ml-auto rounded-md border px-2 py-0.5 text-[11px] ${onlyBadge ? "border-amber-500/60 bg-amber-500/10 text-amber-300" : "border-court-600 text-slate-400"}`}>
          只看带徽章
        </button>
        <span className="text-[11px] text-slate-500">更新于 {doc ? relativeBy(doc.ts) : "-"}</span>
      </div>

      {loading && !doc ? (
        <div className="h-40 animate-pulse rounded-xl bg-court-800" />
      ) : (
        <div className="overflow-hidden rounded-xl border border-court-700">
          <table className="w-full text-sm">
            <thead className="bg-court-800 text-left text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">卡</th>
                <th className="hidden px-3 py-2 sm:table-cell">系列</th>
                <th className="px-2 py-2 text-right">成交价</th>
                <th className="px-2 py-2 text-right">徽章</th>
                <th className="hidden px-2 py-2 text-right md:table-cell">一口价</th>
                <th className="px-3 py-2 text-right">端</th>
                <th className="hidden px-3 py-2 text-right sm:table-cell">时间</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r: LiveSale, i) => {
                const rar = rarity(r.ov);
                return (
                  <tr key={`${r.c}-${r.t}-${r.b}-${i}`} className="border-t border-court-700/60 bg-court-900/40 hover:bg-court-800/60">
                    <td className="px-3 py-2">
                      {HAS_PAGE.has(r.c) ? (
                        <Link href={`/player/${r.c}/`} className="group">
                          <span className={`font-black ${rar.text}`}>{r.ov ?? "-"}</span>
                          <span className="ml-2 text-slate-100 group-hover:text-accent">{r.n}</span>
                        </Link>
                      ) : (
                        <span>
                          <span className={`font-black ${rar.text}`}>{r.ov ?? "-"}</span>
                          <span className="ml-2 text-slate-100">{r.n}</span>
                        </span>
                      )}
                      {(r.f ? 1 : 0) + (r.g ? 1 : 0) > 0 && (
                        <span className="ml-1.5 space-x-1 text-[10px] text-slate-500">
                          {r.f ? <span>闪</span> : null}
                          {r.g ? <span>原主</span> : null}
                        </span>
                      )}
                    </td>
                    <td className="hidden px-3 py-2 text-xs text-slate-400 sm:table-cell">{r.th ?? ""}</td>
                    <td className="px-2 py-2 text-right font-mono text-gain">{fmtMt(r.b)}</td>
                    <td className="px-2 py-2 text-right">
                      {r.bd > 0 ? (
                        <span className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-300">
                          +{r.bd}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500">未加</span>
                      )}
                    </td>
                    <td className="hidden px-2 py-2 text-right text-xs text-muted md:table-cell">
                      {r.o ? r.o.toLocaleString("en-US") : "-"}
                    </td>
                    <td className="px-3 py-2 text-right text-[11px] text-slate-400">{platName(r.p)}</td>
                    <td className="hidden px-3 py-2 text-right text-[11px] text-slate-500 sm:table-cell">{relativeBy(r.t)}</td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                    {onlyBadge ? "最近成交里没有加徽章的卡" : "暂无成交"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
