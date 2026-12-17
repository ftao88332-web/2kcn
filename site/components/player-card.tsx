"use client";

import Link from "next/link";
import { useState } from "react";
import { ImageOff, Star, Swords, Trophy, Users } from "lucide-react";
import { IndexCard, fmtNum, withBase } from "@/lib/core";
import { TIER_CN, rarity } from "@/lib/i18n";
import { usePrices } from "@/lib/use-prices";
import { useFavorites } from "@/lib/use-favorites";
import { useCardMarks } from "@/lib/use-card-marks";
import SeriesIcon from "@/components/series-icon";

/** 五档徽章：铜 / 银 / 金 / 名人堂 / 传奇 —— 与详情页同一口径，不含性格类 */
const TIER_LEVELS = [
  { tier: 1, short: "铜", color: "#B77945" },
  { tier: 2, short: "银", color: "#BFC7D1" },
  { tier: 3, short: "金", color: "#EABF53" },
  { tier: 4, short: "名", color: "#A78BFA" },
  { tier: 5, short: "传", color: "#F59E0B" },
] as const;

export type PlayerCardVariant = "grid" | "wide";

/** 全站唯一的球员卡组件：卡库、首页、市场热门都必须用它渲染。
 *  卡面保持原版素材不被遮挡；OVR / 品质 / 徽章 / 双端价格全部放在信息区，
 *  避免与游戏卡面自带的 OVR、队徽、徽章标重复。 */
export default function PlayerCard({
  card,
  isNew,
  variant = "grid",
  footer,
}: {
  card: IndexCard;
  isNew?: boolean;
  variant?: PlayerCardVariant;
  /** 额外信息（如成交笔数），放在价格行右侧 */
  footer?: React.ReactNode;
}) {
  const { doc } = usePrices();
  const { has, toggle } = useFavorites();
  const marks = useCardMarks();
  const [imgOk, setImgOk] = useState(true);
  const fav = has(card.id);
  const rar = rarity(card.overall);
  const price = doc?.cards?.[String(card.id)];
  const tiers = (card.badge_tiers ?? null) as Record<string, number> | null;
  const total = card.badge_count ?? null;

  const inRank = marks.rank.has(card.id);
  const inLineup = marks.lineup.has(card.id);
  const inCompare = marks.compare.has(card.id);

  return (
    <article data-variant={variant} className="group relative flex flex-col overflow-hidden rounded-xl border border-court-600 bg-court-700 shadow-card transition duration-200 hover:-translate-y-0.5 hover:border-slate-500/70">
      <Link href={`/player/${card.id}/`} className="relative block" aria-label={`${card.name} ${card.overall ?? ""} OVR 详情`}>
        <div className="relative aspect-[2/3] w-full overflow-hidden bg-court-900">
          {card.image && imgOk ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={withBase(card.image)}
              alt={card.name}
              loading="lazy"
              onError={() => setImgOk(false)}
              className="h-full w-full object-cover object-top transition duration-300 group-hover:scale-[1.02]"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-court-800 text-slate-600">
              <ImageOff size={22} />
              <span className="text-[10px]">暂无卡面</span>
            </div>
          )}

          {isNew && (
            <span className="absolute bottom-1.5 left-1.5 rounded bg-accent px-1.5 py-0.5 text-[9px] font-black leading-none text-[#08121c]">
              新卡
            </span>
          )}
        </div>
      </Link>

      <button
        type="button"
        onClick={() => toggle(card.id)}
        title={fav ? "取消收藏" : "收藏"}
        aria-pressed={fav}
        className={`absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-md bg-court-900/80 backdrop-blur-sm transition hover:bg-court-650 ${
          fav ? "text-amber-300" : "text-slate-300"
        }`}
      >
        <Star size={14} className={fav ? "fill-amber-300" : ""} />
      </button>

      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={`shrink-0 rounded border border-court-600 bg-court-900/70 px-1 py-0.5 font-mono text-sm font-black leading-none ${rar.text}`}>
            {card.overall ?? "?"}
          </span>
          <Link href={`/player/${card.id}/`} className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-bold leading-tight text-ink transition group-hover:text-accent sm:text-[13px]">{card.name}</p>
          </Link>
        </div>

        <div className="flex min-w-0 items-center gap-1.5">
          <p className="min-w-0 flex-1 truncate text-[10px] text-muted">
            <span className="text-slate-500">{card.position ?? "—"}{card.sec ? `/${card.sec}` : ""}</span>
            {" · "}
            {card.collection ?? "—"}
            {card.theme && card.theme !== card.collection ? <span className="text-slate-500"> · {card.theme}</span> : null}
          </p>
          {card.tier != null && (
            <span className="shrink-0" title={`品质：${TIER_CN[card.tier] ?? `tier ${card.tier}`}`}>
              <SeriesIcon tier={card.tier} size={16} />
            </span>
          )}
        </div>

        {/* 五档徽章：铜 / 银 / 金 / 名人堂 / 传奇 */}
        <div className="flex items-center gap-1" title={total != null ? `共 ${total} 枚徽章` : "徽章数据未收录"}>
          {tiers ? (
            TIER_LEVELS.map((l) => {
              const n = tiers[String(l.tier)] ?? 0;
              return (
                <span
                  key={l.tier}
                  className={`inline-flex min-w-[20px] items-center justify-center gap-0.5 rounded px-0.5 py-[1px] font-mono text-[10px] leading-none ${
                    n ? "" : "opacity-35"
                  }`}
                  style={{ color: l.color, background: `${l.color}1f` }}
                  title={`${l.short}徽章 ${n} 枚`}
                >
                  <span className="font-sans text-[8px] opacity-80">{l.short}</span>
                  {n}
                </span>
              );
            })
          ) : (
            <span className="text-[10px] text-slate-500">徽章 {total ?? "—"}</span>
          )}
          {total != null && <span className="ml-auto hidden font-mono text-[10px] text-muted sm:inline">{total} 枚</span>}
        </div>

        {/* 双端价格 */}
        <div className="mt-auto flex items-end justify-between gap-1 border-t border-court-600/70 pt-1.5">
          <div className="flex min-w-0 flex-col gap-0.5 font-mono text-[10px] leading-tight">
            <span className="flex items-baseline gap-1 text-muted">
              <span className="text-[9px] text-slate-500">主机</span>
              <b className={price?.co != null ? "text-gain" : "text-slate-600"}>
                {price?.co != null ? fmtNum(price.co) : "—"}
              </b>
            </span>
            <span className="flex items-baseline gap-1 text-muted">
              <span className="text-[9px] text-slate-500">PC</span>
              <b className={price?.pc != null ? "text-accent" : "text-slate-600"}>
                {price?.pc != null ? fmtNum(price.pc) : "—"}
              </b>
            </span>
          </div>
          {footer}
        </div>

        {/* 排名 / 比较 / 阵容 状态 */}
        {(inRank || inLineup || inCompare) && (
          <div className="flex flex-wrap items-center gap-1">
            {inRank && <Mark icon={<Trophy size={9} />} label="排名" tone="text-warning" />}
            {inCompare && <Mark icon={<Swords size={9} />} label="比较" tone="text-accent" />}
            {inLineup && <Mark icon={<Users size={9} />} label="阵容" tone="text-gain" />}
          </div>
        )}
      </div>
    </article>
  );
}

function Mark({ icon, label, tone }: { icon: React.ReactNode; label: string; tone: string }) {
  return (
    <span className={`inline-flex items-center gap-0.5 rounded border border-court-600 bg-court-900/70 px-1 py-[1px] text-[9px] ${tone}`}>
      {icon}
      {label}
    </span>
  );
}
