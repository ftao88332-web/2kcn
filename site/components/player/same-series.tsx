"use client";

/** 同系列推荐：只从真实索引数据里按主题/系列字段筛选，排除当前卡；
 *  找不到同系列卡时整块不渲染，不做随机、不做填充。 */

import { useMemo } from "react";
import cardsIndex from "@/data/cards_index.json";
import type { IndexCard } from "@/lib/core";
import PlayerCard from "@/components/player-card";
import { Section } from "@/components/layout/page-container";

const ALL = cardsIndex as unknown as IndexCard[];
const MAX = 6;

/** 纯查询：详情页用它决定要不要给「同系列」放锚点入口 */
export function sameSeriesOf(card: IndexCard): IndexCard[] {
  const theme = card.theme ?? null;
  const collection = card.collection ?? null;
  if (!theme && !collection) return [];
  return ALL
    .filter((c) => c.id !== card.id)
    .filter((c) => (theme ? c.theme === theme : c.collection === collection))
    .sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0) || b.id - a.id)
    .slice(0, MAX);
}

export default function SameSeriesCards({ card }: { card: IndexCard }) {
  const same = useMemo(() => sameSeriesOf(card), [card]);

  if (!same.length) return null;

  return (
    <Section id="series" title="同系列" en="Same Series" extra={`${same.length} 张`}>
      <p className="mb-2 text-[11px] text-muted">
        同一系列 <span className="text-ink/90">{card.theme ?? card.collection}</span> 的其他卡，按总评排序。
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {same.map((c) => <PlayerCard key={c.id} card={c} />)}
      </div>
    </Section>
  );
}
