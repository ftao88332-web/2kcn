"use client";

import Link from "next/link";
import { useState } from "react";
import { IndexCard, withBase } from "@/lib/core";
import { lengthText, weightText } from "@/lib/units";
import { TIER_CN, TIER_EN, TIER_COLOR, rarity } from "@/lib/i18n";
import { LEVELS, badgeTierSummary } from "@/lib/services/badges";
import SeriesIcon from "@/components/series-icon";
import { useFavorites } from "@/lib/use-favorites";

function Chip({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-court-600/70 bg-court-900/50 px-2.5 py-1.5">
      <p className="text-[10px] text-muted">{label}</p>
      <p className="mt-0.5 truncate text-xs font-medium text-ink">{value}</p>
    </div>
    );
}

/** 盾形外框（2KDB 徽章汇总同款）：外圈上色，内芯深色，中间放数字 */
const SHIELD_CLIP = "polygon(50% 0%, 100% 16%, 100% 62%, 50% 100%, 0% 62%, 0% 16%)";

function TierShield({ name, color, n }: { name: string; color: string; n: number }) {
  const empty = n === 0;
  return (
    <div className="flex w-12 flex-col items-center gap-1" title={`${name}徽章 ${n} 枚`}>
      <div
        className="h-12 w-11 p-[1.5px]"
        style={{ clipPath: SHIELD_CLIP, background: empty ? "rgba(100,116,139,0.5)" : `${color}99` }}
      >
        <div
          className="grid h-full w-full place-items-center"
          style={{ clipPath: SHIELD_CLIP, background: empty ? "#0E1626" : "#0B1220" }}
        >
          <span
            className="font-mono text-base font-black leading-none"
            style={{ color: empty ? "#64748B" : color }}
          >
            {n}
          </span>
        </div>
      </div>
      <span
        className="whitespace-nowrap text-[10px] leading-none"
        style={{ color: empty ? "#64748B" : color }}
      >
        {name}
      </span>
    </div>
  );
}

/** 详情页头部：大卡图（contain 不裁切）+ 关键资料 + 收藏/比较。 */
export default function PlayerHeader({ card }: { card: IndexCard }) {
  const { has, toggle } = useFavorites();
  const fav = has(card.id);
  const [imgOk, setImgOk] = useState(true);
  const rar = rarity(card.overall);
  const badges = (card.badges ?? {}) as Record<string, number>;
  const summary = badgeTierSummary(badges);
  const tiers = [...LEVELS].sort((a, b) => a.tier - b.tier);

  return (
    <section className="overflow-hidden rounded-2xl border border-court-600 bg-court-800 shadow-lg shadow-black/25">
      <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,320px),minmax(0,1fr)] md:gap-6 md:p-5 lg:grid-cols-[minmax(0,360px),minmax(0,1fr)]">
        {/* 卡图：保留原比例，不裁切 */}
        <div className="relative mx-auto flex w-full max-w-[360px] items-center justify-center rounded-xl border border-court-600 bg-gradient-to-b from-court-700/60 to-court-900/60 p-2">
          {card.image && imgOk ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={withBase(card.image)}
              alt={card.name}
              onError={() => setImgOk(false)}
              className="h-[330px] w-full object-contain sm:h-[380px] md:h-[400px] lg:h-[440px]"
              style={{ imageRendering: "auto" }}
            />
          ) : (
            <div className="grid h-[300px] w-full place-items-center text-xs text-muted sm:h-[360px] md:h-[400px]">
              暂无卡面
            </div>
          )}
          {card.tier != null && (
            <span className="absolute left-2 top-2 z-10 inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10px] font-bold shadow"
              style={{
                color: TIER_COLOR[card.tier] ?? "#94a3b8",
                background: "#0B1220f0",
                border: `1px solid ${TIER_COLOR[card.tier] ?? "#94a3b8"}88`,
              }}>
              <SeriesIcon tier={card.tier} size={13} />
              {TIER_CN[card.tier] ?? `tier ${card.tier}`}
              {TIER_EN[card.tier] ? ` · ${TIER_EN[card.tier]}` : ""}
            </span>
          )}
        </div>

        {/* 资料 */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
            <p className={`font-mono text-5xl font-black leading-none sm:text-6xl ${rar.text}`}>{card.overall ?? "?"}</p>
            <div className="min-w-0">
              <h1 className="break-words text-2xl font-black leading-tight text-ink sm:text-3xl">{card.name}</h1>
              <p className="mt-1 text-xs text-muted">
                <span className="text-ink/90">{card.team ?? "自由球员"}</span>
                {" · "}
                <span className="font-mono text-ink/90">
                  {card.position ?? "-"}{card.sec ? ` / ${card.sec}` : ""}
                </span>
                {(card.theme || card.collection) && <span> · {card.theme || card.collection}</span>}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button onClick={() => toggle(card.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs transition ${fav ? "border-amber-400/60 bg-amber-400/10 text-amber-300" : "border-court-600 text-slate-400 hover:text-ink"}`}>
              {fav ? "★ 已收藏" : "☆ 收藏"}
            </button>
            <Link href={`/compare/?ids=${card.id}`}
              className="rounded-lg border border-court-600 px-3 py-1.5 text-xs text-slate-400 transition hover:border-accent/60 hover:text-accent">
              加入比较
            </Link>
            <Link href="/lineup/"
              title="打开阵容构建页，可在其中挑卡"
              className="rounded-lg border border-court-600 px-3 py-1.5 text-xs text-slate-400 transition hover:border-accent/60 hover:text-accent">
              打开阵容构建
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <Chip label="进攻总评" value={card.off_overall ?? "—"} />
            <Chip label="防守总评" value={card.def_overall ?? "—"} />
            <Chip label="徽章" value={`${summary.total} 枚`} />
            <Chip label="身高" value={lengthText(card.height_cm)} />
            <Chip label="体重" value={weightText(card.weight_kg, card.weight_lb, { withLb: true })} />
            <Chip label="臂展" value={lengthText(card.wingspan_cm)} />
            <Chip label="卡包 / 系列" value={card.theme || card.collection || "—"} />
            <Chip label="出卡日期" value={card.release_date ?? "未收录"} />
          </div>

          <div className="w-fit rounded-xl border border-court-600/70 bg-court-900/40 px-3 py-2">
            <div className="mb-1.5 flex items-baseline gap-2">
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted">徽章档位</span>
              <span className="font-mono text-[11px] text-slate-400">共 {summary.total} 枚</span>
            </div>
            <div className="flex items-start gap-2.5">
              {tiers.map((l) => (
                <TierShield key={l.tier} name={l.name_zh} color={l.color} n={summary.tiers[l.tier] ?? 0} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
