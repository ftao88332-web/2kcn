"use client";

/** 球员详情页：Hero → 成交历史 → 属性 → 徽章 → 动作包 → 热区 → 同系列。
 *  锚点 id 与旧版一一对应（history / attributes / badges / animations / hotzones），
 *  外链 /player/<id>/#history 继续可用。 */

import { useState } from "react";
import { IndexCard } from "@/lib/core";
import { Section } from "@/components/layout/page-container";
import PlayerHero from "@/components/player/player-hero";
import PlayerNav, { type NavItem } from "@/components/player/player-nav";
import PlayerAttributes from "@/components/player/player-attributes";
import PlayerBadges from "@/components/player/player-badges";
import { AnimationsGrid, Hotzones } from "@/components/detail-sections";
import { AuctionHistoryPanel } from "@/components/auction-history";
import SameSeriesCards, { sameSeriesOf } from "@/components/player/same-series";
import { badgeTierSummary } from "@/lib/services/badges";

export default function PlayerDetail({ card }: { card: IndexCard }) {
  const [openAnim, setOpenAnim] = useState(false);
  const badges = (card.badges ?? {}) as Record<string, number>;
  const hz = (card.hotzones ?? {}) as Record<string, unknown>;
  const hasHz = Object.keys(hz).length > 0;
  const hasAnim = Boolean(card.animations && Object.keys(card.animations).length);
  const hasSeries = sameSeriesOf(card).length > 0;
  const badgeCount = badgeTierSummary(badges).total;

  // 顺序与页面一致：成交历史在最前，外部 #history 链接直接落到第二块
  const items: NavItem[] = [
    { id: "history", label: "成交历史", en: "History" },
    { id: "attributes", label: "属性", en: "Attributes" },
    { id: "badges", label: "徽章", en: "Badges" },
    { id: "animations", label: "动作包", en: "Animations", disabled: !hasAnim },
    { id: "hotzones", label: "热区", en: "Hot Zones", disabled: !hasHz },
    { id: "series", label: "同系列", en: "Series", disabled: !hasSeries },
  ];

  return (
    <div className="space-y-4">
      <PlayerHero card={card} />
      <PlayerNav items={items} />

      <Section id="history" title="成交历史" en="Auction History" extra="逐笔成交，只追加不删除">
        <AuctionHistoryPanel cardId={card.id} />
      </Section>

      <Section id="attributes" title="属性" en="Attributes">
        <PlayerAttributes attrs={(card.attrs ?? {}) as Record<string, unknown>} />
      </Section>

      <Section id="badges" title="徽章" en="Badges" extra={`${badgeCount} 枚`}>
        <PlayerBadges badges={badges} />
      </Section>

      {hasAnim && (
        <Section
          id="animations"
          title="动作包"
          en="Animations"
          extra={`${Object.keys(card.animations as object).length} 项`}
        >
          <div className={openAnim ? "" : "relative max-h-[460px] overflow-hidden"}>
            <AnimationsGrid animations={card.animations as Record<string, unknown>} />
            {!openAnim && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-court-800 via-court-800/80 to-transparent" />
            )}
          </div>
          <button
            type="button"
            onClick={() => setOpenAnim((v) => !v)}
            className="sk-btn sk-btn-sm mt-2 w-full"
          >
            {openAnim ? "收起动作包" : `展开全部 ${Object.keys(card.animations as object).length} 项动作`}
          </button>
        </Section>
      )}

      {hasHz && (
        <Section
          id="hotzones"
          title="投篮热区"
          en="Hot Zones"
          extra="2K27 原始热区，不代表命中率"
        >
          <Hotzones hz={hz} />
        </Section>
      )}

      <SameSeriesCards card={card} />
    </div>
  );
}
