"use client";

import { useState } from "react";
import { IndexCard } from "@/lib/core";
import PlayerHeader from "@/components/player/player-header";
import PlayerNav, { type NavItem } from "@/components/player/player-nav";
import PlayerAttributes from "@/components/player/player-attributes";
import PlayerBadges from "@/components/player/player-badges";
import { AnimationsGrid, DuoRow, EvoRow, Hotzones } from "@/components/detail-sections";
import PricePanel from "@/components/price-panel";
import { AuctionHousePanel } from "@/components/auction-house";
import { AuctionHistoryPanel } from "@/components/auction-history";

/** 模块卡片外壳：统一标题、锚点与滚动留白（吸顶导航约 110px） */
function Block({
  id, title, en, extra, children,
}: {
  id: string;
  title: string;
  en?: string;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      style={{ scrollMarginTop: 118 }}
      className="rounded-xl border border-court-600 bg-court-800 p-4 shadow-lg shadow-black/10 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-court-600 pb-2">
        <h2 className="text-sm font-bold text-ink sm:text-base">{title}</h2>
        {en && <span className="text-[10px] uppercase tracking-widest text-slate-500">{en}</span>}
        {extra && <span className="ml-auto text-[11px] text-muted">{extra}</span>}
      </div>
      {children}
    </section>
  );
}

export default function PlayerDetail({ card }: { card: IndexCard }) {
  const [openAnim, setOpenAnim] = useState(false);
  const badges = (card.badges ?? {}) as Record<string, number>;
  const hz = (card.hotzones ?? {}) as Record<string, unknown>;
  const hasHz = Object.keys(hz).length > 0;
  const hasAnim = Boolean(card.animations && Object.keys(card.animations).length);
  const badgeCount = Object.values(badges).filter((v) => typeof v === "number" && v > 0).length;
  const plays = (card.plays ?? []) as string[];

  const items: NavItem[] = [
    { id: "overview", label: "概览", en: "Overview" },
    { id: "attributes", label: "属性", en: "Attributes" },
    { id: "badges", label: "徽章", en: "Badges" },
    { id: "animations", label: "动作包", en: "Animations", disabled: !hasAnim },
    { id: "hotzones", label: "热区", en: "Hot Zones", disabled: !hasHz },
    { id: "auction", label: "拍卖行", en: "Auction House" },
    { id: "history", label: "成交历史", en: "History" },
    { id: "market", label: "行情", en: "Market" },
  ];

  return (
    <div className="space-y-4">
      <PlayerHeader card={card} />
      <PlayerNav items={items} />

      <Block id="overview" title="概览" en="Overview"
        extra={plays.length > 0 ? `${plays.length} 个打法标签` : undefined}>
        {plays.length > 0 ? (
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">打法标签</span>
            {plays.map((p) => (
              <span key={p} className="rounded border border-court-600 bg-court-900/60 px-1.5 py-0.5 text-[11px] text-muted">
                {p}
              </span>
            ))}
          </div>
        ) : (
          <p className="mb-4 text-[11px] text-slate-500">该卡暂无打法标签收录。</p>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-2 text-[11px] font-bold tracking-widest text-muted">双人组 DUO</p>
            {card.duos && card.duos.length > 0
              ? <DuoRow duos={card.duos} />
              : <p className="text-[11px] text-slate-500">该卡没有双人组。</p>}
          </div>
          <div>
            <p className="mb-2 text-[11px] font-bold tracking-widest text-muted">进化路线 EVO</p>
            {card.evos && card.evos.length > 0
              ? <EvoRow evos={card.evos} />
              : <p className="text-[11px] text-slate-500">该卡没有进化阶段。</p>}
          </div>
        </div>
      </Block>

      <Block id="attributes" title="属性" en="Attributes">
        <PlayerAttributes attrs={(card.attrs ?? {}) as Record<string, unknown>} />
      </Block>

      <Block id="badges" title="徽章" en="Badges" extra={`${badgeCount} 枚`}>
        <PlayerBadges badges={badges} />
      </Block>

      {hasAnim && (
        <Block id="animations" title="动作包" en="Animations"
          extra={`${Object.keys(card.animations as object).length} 项`}>
          <div className={openAnim ? "" : "relative max-h-[460px] overflow-hidden"}>
            <AnimationsGrid animations={card.animations as Record<string, unknown>} />
            {!openAnim && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-court-800 via-court-800/80 to-transparent" />
            )}
          </div>
          <button
            onClick={() => setOpenAnim((v) => !v)}
            className="mt-2 w-full rounded-lg border border-court-600 py-1.5 text-[11px] text-slate-400 transition hover:border-accent/50 hover:text-accent">
            {openAnim ? "收起动作包" : `展开全部 ${Object.keys(card.animations as object).length} 项动作`}
          </button>
        </Block>
      )}

      {hasHz && (
        <Block id="hotzones" title="投篮热区" en="Hot Zones"
          extra="2K27 原始热区，不代表命中率">
          <Hotzones hz={hz} />
        </Block>
      )}

      <Block id="auction" title="拍卖行" en="Auction House" extra="真实挂单，不做价格推算">
        <AuctionHousePanel cardId={card.id} />
      </Block>

      <Block id="history" title="成交历史" en="Auction History" extra="逐笔成交，只追加不删除">
        <AuctionHistoryPanel cardId={card.id} />
      </Block>

      <Block id="market" title="市场行情" en="Market" extra="主机 / PC 分开采集">
        <PricePanel cardId={card.id} />
      </Block>
    </div>
  );
}
