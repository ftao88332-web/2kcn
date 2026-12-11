"use client";

import Link from "next/link";
import { ATTR_CN, ANIM_GROUPS, animCn } from "@/lib/i18n";
import { badgeName } from "@/lib/badge-lexicon";
import type { IndexCard } from "@/lib/core";

/* ---------------- 动作包 ---------------- */
export function AnimationsGrid({ animations }: { animations: Record<string, unknown> }) {
  const entries = Object.entries(animations).filter(([, v]) => typeof v === "string" && v);
  if (!entries.length) return <p className="text-sm text-muted">动作包数据暂缺。</p>;
  return (
    <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 lg:grid-cols-3">
      {ANIM_GROUPS.map((g) => {
        const rows = g.keys.filter((k) => animations[k] != null);
        if (!rows.length) return null;
        return (
          <div key={g.en}>
            <p className="mb-2.5 border-b border-court-600 pb-1.5 text-[11px] font-bold uppercase tracking-widest text-muted">
              {g.cn} <span className="opacity-60">{g.en}</span>
            </p>
            <div className="space-y-2">
              {rows.map((k) => (
                <div key={k} className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-muted">{animCn(k)}</span>
                  <span className="truncate text-right text-ink/90">{String(animations[k])}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- 双人组 / 进化 ---------------- */
export function DuoRow({ duos }: { duos: NonNullable<IndexCard["duos"]> }) {
  return (
    <div className="space-y-2">
      {duos.map((d) => (
        <Link key={d.id} href={`/player/${d.id}/`}
          className="flex items-center gap-3 rounded-lg border border-court-600 bg-court-900/50 px-3 py-2 hover:border-accent/60 hover:bg-court-700/60">
          <span className="font-black text-accent">{d.overall ?? "?"}</span>
          <span className="text-sm text-ink">{d.name ?? "搭档卡"}</span>
          {d.position && <span className="text-[11px] text-slate-500">{d.position}</span>}
          <span className="ml-auto text-xs text-muted">查看搭档 →</span>
        </Link>
      ))}
    </div>
  );
}

export function EvoRow({ evos }: { evos: NonNullable<IndexCard["evos"]> }) {
  return (
    <div className="space-y-2.5">
      {evos.map((e, i) => (
        <div key={i} className="rounded-lg border border-court-600 bg-court-900/50 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[11px] font-bold text-accent">阶段 {e.stage ?? i + 1}</span>
            {e.label && <span className="text-sm text-ink">{e.label}</span>}
            <span className="ml-auto text-[11px] text-muted">进化加成</span>
          </div>
          {e.gains && e.gains.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {e.gains.map((g) => (
                <span key={g.k} className="rounded bg-court-700/60 px-1.5 py-0.5 text-[11px] text-ink/90">
                  {ATTR_CN[g.k] ?? badgeName(g.k).zh}{" "}
                  <span className="font-bold text-accent">+{g.d}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-1.5 text-[11px] text-muted">该阶段无加成数据</p>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------------- 热区 ---------------- */
type Zone = [key: string, label: string, x: number, y: number, w: number, h: number];

// 半场俯视网格：三分 5 格 + 中距离 5 格 + 近筐 3 格 + 篮下（铺满半场，白线切分）
const HZ_ZONES: Zone[] = [
  ["hz_3pt_left", "左翼三分", 20, 20, 56, 102],
  ["hz_3pt_left_center", "左弧顶三分", 76, 20, 56, 102],
  ["hz_3pt_center", "弧顶三分", 132, 20, 56, 102],
  ["hz_3pt_right_center", "右弧顶三分", 188, 20, 56, 102],
  ["hz_3pt_right", "右翼三分", 244, 20, 56, 102],
  ["hz_mid_left", "左中距离", 20, 122, 56, 86],
  ["hz_mid_left_center", "左腰中距离", 76, 122, 56, 86],
  ["hz_mid_center", "罚球线", 132, 122, 56, 86],
  ["hz_mid_right_center", "右腰中距离", 188, 122, 56, 86],
  ["hz_mid_right", "右中距离", 244, 122, 56, 86],
  ["hz_close_left", "左侧低位", 20, 208, 90, 92],
  ["hz_close_middle", "正面近筐", 110, 208, 100, 60],
  ["hz_close_right", "右侧低位", 210, 208, 90, 92],
  ["hz_under_basket", "篮下", 110, 268, 100, 32],
];

/** 四级配色强对比：亮红 > 品红 > 中性灰 > 冷蓝，避免相邻两档看不出来（白线仍切块） */
const hzFill = (v: number) => (v >= 3 ? "#FF1744" : v === 2 ? "#E91E63" : v === 1 ? "#8E8E93" : "#2F6FED");
const hzText = (v: number) => (v >= 3 ? "#FF6B7F" : v === 2 ? "#F06292" : v === 1 ? "#B4BAC5" : "#7BA0F5");
const hzName = (v: number) => (v >= 3 ? "大热" : v === 2 ? "热" : v === 1 ? "常规" : "冷区");

export function Hotzones({ hz }: { hz: Record<string, unknown> }) {
  const val = (k: string) => (k in hz ? Number(hz[k]) : -1);
  return (
    <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-start sm:gap-8">
      <svg viewBox="0 0 320 320" className="h-60 w-60 shrink-0 sm:h-80 sm:w-80" role="img" aria-label="投篮热区半场图">
        {/* 底色 */}
        <rect x="20" y="20" width="280" height="280" rx="3" fill="#030712" />

        {HZ_ZONES.map(([key, label, x, y, w, h]) => {
          const v = val(key);
          if (v < 0) return null;
          return (
            <rect key={key} x={x} y={y} width={w} height={h}
              fill={hzFill(v)} stroke="#EAEAEA" strokeWidth="1.5">
              <title>{`${label}：${hzName(v)}${v > 0 ? `（${v}）` : ""}`}</title>
            </rect>
          );
        })}

        {/* 球场线：白色细线压在热区之上 */}
        <g fill="none" stroke="#EAEAEA" strokeWidth="1.6" opacity=".95">
          <rect x="20" y="20" width="280" height="280" rx="3" />
          <path d="M20 260 A140 140 0 0 1 300 260" />
          <rect x="110" y="208" width="100" height="92" />
          <circle cx="160" cy="190" r="26" />
          <line x1="145" y1="298" x2="175" y2="298" strokeWidth="3" />
          <circle cx="160" cy="272" r="6" strokeWidth="1.4" />
        </g>
      </svg>

      <div className="min-w-0 flex-1 space-y-3 text-[11px] leading-5 text-muted">
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#FF1744] align-[-1px]" />大热</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#E91E63] align-[-1px]" />热</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#8E8E93] align-[-1px]" />常规</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#2F6FED] align-[-1px]" />冷区</span>
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          {HZ_ZONES.map(([key, label]) => {
            const v = val(key);
            return (
              <span key={key}
                className="flex items-center justify-between gap-2 rounded border border-court-600/60 bg-court-900/40 px-1.5 py-[3px]">
                <span className="truncate">{label}</span>
                <span className="shrink-0 font-medium"
                  style={{ color: v < 0 ? "#475569" : hzText(v) }}>
                  {v < 0 ? "未收录" : hzName(v)}
                </span>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
