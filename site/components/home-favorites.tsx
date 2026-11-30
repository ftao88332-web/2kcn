"use client";

import Link from "next/link";
import { useMemo } from "react";
import cards from "@/data/cards_index.json";
import { IndexCard } from "@/lib/core";
import { useFavorites } from "@/lib/use-favorites";
import { rarity } from "@/lib/i18n";

const CARDS = cards as unknown as IndexCard[];

/** 首页「我的收藏」条：没收藏就什么都不显示（原来是涨跌榜组件的一部分）。 */
export default function HomeFavorites() {
  const { favs } = useFavorites();
  const rows = useMemo(() => {
    const byId = new Map(CARDS.map((c) => [String(c.id), c]));
    return favs.map((id) => byId.get(String(id))).filter(Boolean).slice(0, 12) as IndexCard[];
  }, [favs]);

  if (!rows.length) return null;

  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-sm font-bold text-slate-300">我的收藏</h2>
        <Link href="/cards/?fav=1" className="text-xs text-accent hover:underline">去卡库 →</Link>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {rows.map((c) => (
          <Link key={c.id} href={`/card/${c.id}/`}
            className="rounded-lg border border-court-600 bg-court-800 px-2 py-1 text-xs text-slate-300 hover:border-accent/50">
            <b className={`mr-1 ${rarity(c.overall).text}`}>{c.overall}</b>{c.name}
          </Link>
        ))}
      </div>
    </section>
  );
}
