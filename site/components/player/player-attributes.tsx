"use client";

import { useState } from "react";
import { ATTR_CN } from "@/lib/i18n";

type Side = "off" | "def" | "body";

interface Section {
  id: string;
  cn: string;
  en: string;
  side: Side;
  keys: string[];
}

/** 详情页属性分区：投篮 / 终结 / 组织 / 防守 / 篮板 / 身体（与 2kdb 字段一一对应） */
const SECTIONS: Section[] = [
  {
    id: "shooting", cn: "投篮", en: "SHOOTING", side: "off",
    keys: ["shot_close", "shot_mid", "shot_3pt", "free_throw", "shot_iq", "offensive_consistency"],
  },
  {
    id: "finishing", cn: "终结", en: "FINISHING", side: "off",
    keys: ["driving_layup", "driving_dunk", "standing_dunk", "post_control", "post_hook", "post_fade", "draw_foul", "hands"],
  },
  {
    id: "playmaking", cn: "组织", en: "PLAYMAKING", side: "off",
    keys: ["ball_handle", "speed_with_ball", "passing_accuracy", "passing_vision", "passing_iq"],
  },
  {
    id: "defense", cn: "防守", en: "DEFENSE", side: "def",
    keys: ["perimeter_defense", "interior_defense", "help_defense_iq", "pass_perception", "steal", "block", "defensive_consistency", "lateral_quickness"],
  },
  {
    id: "rebounding", cn: "篮板", en: "REBOUNDING", side: "def",
    keys: ["offensive_rebound", "defensive_rebound"],
  },
  {
    id: "physical", cn: "身体", en: "PHYSICAL", side: "body",
    keys: ["speed", "acceleration", "agility", "vertical", "strength", "stamina", "hustle", "intangibles", "potential"],
  },
];

const FILTERS: { key: Side | "all"; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "off", label: "进攻" },
  { key: "def", label: "防守" },
  { key: "body", label: "身体" },
];

const known = new Set(SECTIONS.flatMap((s) => s.keys));
const barColor = (v: number) =>
  v >= 95 ? "bg-accent" : v >= 90 ? "bg-accent/70" : v >= 80 ? "bg-accent/40"
    : v >= 70 ? "bg-muted/40" : "bg-muted/25";
const numColor = (v: number) =>
  v >= 95 ? "text-accent font-bold" : v >= 90 ? "text-accent" : "text-ink/90";

/** 属性名 + 数值 + 进度条；缺失显示「未收录」，不按 0 处理。
 *  手机：名称与数值一行、进度条占满下一行；≥sm：单行三栏。 */
function Row({ k, value }: { k: string; value: unknown }) {
  const num = typeof value === "number" ? value : null;
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
      <div className="flex items-baseline justify-between gap-2 sm:contents">
        <span className="min-w-0 truncate text-[11px] text-muted sm:w-[4.5rem] sm:shrink-0" title={ATTR_CN[k] ?? k}>
          {ATTR_CN[k] ?? k}
        </span>
        <span className={`shrink-0 font-mono text-xs sm:hidden ${num != null ? numColor(num) : "text-[10px] text-slate-600"}`}>
          {num ?? "未收录"}
        </span>
      </div>
      <div className="h-1.5 min-w-0 flex-1 rounded-full bg-court-700">
        {num != null && (
          <div className={`h-1.5 rounded-full ${barColor(num)}`} style={{ width: `${Math.min(100, Math.max(0, num))}%` }} />
        )}
      </div>
      {num != null ? (
        <span className={`hidden w-8 shrink-0 text-right text-xs sm:block ${numColor(num)}`}>{num}</span>
      ) : (
        <span className="hidden w-8 shrink-0 text-right text-[10px] text-slate-600 sm:block">未收录</span>
      )}
    </div>
  );
}

export default function PlayerAttributes({ attrs }: { attrs: Record<string, unknown> }) {
  const [side, setSide] = useState<Side | "all">("all");
  // 词表外但有中文名的数值属性（2kdb 新增字段不至于漏掉）；
  // 采样噪声字段（durability_a/_b、true_overall 等）不可靠，不展示
  const extra = Object.keys(attrs).filter(
    (k) => !known.has(k) && Boolean(ATTR_CN[k]) && typeof attrs[k] === "number",
  );

  const list = SECTIONS.filter((s) => side === "all" || s.side === side);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setSide(f.key)}
            className={`rounded-md border px-2.5 py-1 text-[11px] ${side === f.key ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400 hover:text-ink"}`}>
            {f.label}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-slate-500">
          共 {SECTIONS.reduce((n, s) => n + s.keys.length, 0) + extra.length} 项属性
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
        {list.map((s) => (
          <div key={s.id} className="min-w-0 rounded-lg border border-court-600/60 bg-court-900/40 p-2.5">
            <p className="mb-2 flex items-baseline gap-1.5 border-b border-court-600 pb-1.5 text-[11px] font-bold tracking-widest text-muted">
              {s.cn}
              <span className="text-[9px] font-normal opacity-60">{s.en}</span>
            </p>
            <div className="space-y-2">
              {s.keys.map((k) => <Row key={k} k={k} value={attrs[k]} />)}
            </div>
          </div>
        ))}
        {extra.length > 0 && side === "all" && (
          <div className="min-w-0 rounded-lg border border-court-600/60 bg-court-900/40 p-2.5">
            <p className="mb-2 flex items-baseline gap-1.5 border-b border-court-600 pb-1.5 text-[11px] font-bold tracking-widest text-muted">
              其他 <span className="text-[9px] font-normal opacity-60">OTHER</span>
            </p>
            <div className="space-y-2">
              {extra.map((k) => <Row key={k} k={k} value={attrs[k]} />)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
