"use client";

import Link from "next/link";
import { useMemo } from "react";
import cards from "@/data/cards_index.json";
import cardIds from "@/data/card_ids.json";
import { ActiveCard, IndexCard, fmtMt, fmtNum, relativeBy, withBase } from "@/lib/core";
import { useLive, usePrices } from "@/lib/use-prices";
import { rarity } from "@/lib/i18n";

const CARDS = cards as unknown as IndexCard[];
const BY_ID = new Map(CARDS.map((c) => [String(c.id), c]));
const HAS_PAGE = new Set(cardIds as number[]);

/** 市场热门卡片：取两个价格池「成交最活跃」榜里真实有卡面/有详情页的卡，按成交笔数排序。 */
export default function MarketHot() {
  const { doc: live } = useLive();
  const { doc } = usePrices();

  const rows = useMemo(() => {
    const merged: { a: ActiveCard; plat: "co" | "pc" }[] = [
      ...((live?.active ?? doc?.active ?? []) as ActiveCard[]).map((a) => ({ a, plat: "co" as const })),
      ...((live?.activePc ?? doc?.activePc ?? []) as ActiveCard[]).map((a) => ({ a, plat: "pc" as const })),
    ];
    const seen = new Map<string, { a: ActiveCard; plat: "co" | "pc"; card: IndexCard }>();
    for (const { a, plat } of merged) {
      if (!a.id || !HAS_PAGE.has(a.id) || !a.name) continue;
      const card = BY_ID.get(String(a.id));
      if (!card?.image) continue;
      const key = String(a.id);
      const prev = seen.get(key);
      if (!prev || (a.sales ?? 0) > (prev.a.sales ?? 0)) seen.set(key, { a, plat, card });
    }
    return [...seen.values()].sort((p, q) => (q.a.sales ?? 0) - (p.a.sales ?? 0)).slice(0, 8);
  }, [live, doc]);

  if (rows.length < 5) return null;
  const ts = live?.ts ?? doc?.ts ?? "";

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-xl font-black text-white">市场热门卡片</h2>
        <span className="text-[11px] text-slate-500">两个价格池里成交最活跃的卡 · 均价与笔数来自真实成交</span>
        <Link href="/market/" className="ml-auto text-xs text-accent hover:underline">全部行情 →</Link>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {rows.map(({ a, plat, card }) => {
          const rar = rarity(card.overall);
          const price = live?.cards?.[String(card.id)]?.[plat] ?? a.price;
          return (
            <div key={`${plat}-${card.id}`} className={`group relative overflow-hidden rounded-xl border bg-court-800 transition hover:-translate-y-0.5 hover:brightness-110 ${rar.border}`}>
              <Link href={`/player/${card.id}/`}>
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={withBase(card.image as string)} alt={card.name} loading="lazy"
                    className="aspect-[3/4] w-full object-cover object-top" />
                  <div className="absolute left-2 top-2 flex items-baseline gap-1 rounded bg-court-900/75 px-1.5 py-0.5">
                    <span className={`text-base font-black leading-none ${rar.text}`}>{card.overall ?? "?"}</span>
                    <span className="text-[10px] font-bold text-slate-300">{plat === "pc" ? "PC" : "主机"}</span>
                  </div>
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-court-900 via-court-900/80 to-transparent px-2.5 pb-2 pt-7">
                    <p className="truncate text-sm font-bold text-white group-hover:text-accent">{card.name}</p>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`font-mono text-xs ${plat === "pc" ? "text-accent" : "text-gain"}`}>{fmtMt(price)}</span>
                      <span className="text-[10px] text-slate-400">{fmtNum(a.sales)} 笔</span>
                    </div>
                  </div>
                </div>
              </Link>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-slate-500">快照 {relativeBy(ts)} · 每分钟采集</p>
    </section>
  );
}
