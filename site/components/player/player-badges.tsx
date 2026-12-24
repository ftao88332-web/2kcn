"use client";

import { useMemo, useState } from "react";
import BadgeIcon from "@/components/badge-icon";
import { BADGE_BY_ID, BADGE_ORDER, CATEGORIES, LEVELS, isHiddenBadge, levelOf } from "@/lib/services/badges";

interface Owned {
  slug: string;
  tier: number;
  zh: string;
  en: string;
  /** 词库固定序号；词库外为 null，排序时按 en 兜底 */
  order: number | null;
  category?: string;
  categoryZh?: string;
  desc?: string;
}

/** 同级徽章的兜底比较：按 (order, en) 升序。
 *  刻意不用 localeCompare —— 它依赖运行环境默认 locale，
 *  构建机（Linux/en-US）与浏览器（zh-CN）会排出不同顺序，导致 React #425。 */
function byFixedOrder(a: Owned, b: Owned): number {
  const ao = a.order ?? Number.MAX_SAFE_INTEGER;
  const bo = b.order ?? Number.MAX_SAFE_INTEGER;
  if (ao !== bo) return ao - bo;
  // 纯码位比较，不经过 ICU：任何环境结果一致
  if (a.en !== b.en) return a.en < b.en ? -1 : 1;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/** 徽章收藏墙：统计 → 等级/分类筛选 → 图标网格 → 详情弹窗。 */
export default function PlayerBadges({ badges }: { badges: Record<string, number> }) {
  const [tier, setTier] = useState<number | null>(null);
  const [cat, setCat] = useState<string | null>(null);
  const [open, setOpen] = useState<Owned | null>(null);

  const owned = useMemo<Owned[]>(() => {
    return Object.entries(badges)
      .filter(([slug, v]) => typeof v === "number" && v > 0 && !isHiddenBadge(slug))
      .map(([slug, tier]) => {
        const def = BADGE_BY_ID.get(slug);
        const category = def?.category;
        return {
          slug,
          tier: Number(tier),
          zh: def?.name_zh_cn ?? slug.replace(/_/g, " "),
          en: def?.name_en ?? slug.replace(/_/g, " "),
          order: BADGE_ORDER.get(slug) ?? null,
          category,
          categoryZh: category ? CATEGORIES.find((c) => c.id === category)?.name_zh : undefined,
          desc: def?.description_zh_cn,
        };
      })
      .sort((a, b) => b.tier - a.tier || byFixedOrder(a, b));
  }, [badges]);

  const counts = useMemo(() => {
    const c: Record<number, number> = {};
    for (const b of owned) c[b.tier] = (c[b.tier] ?? 0) + 1;
    return c;
  }, [owned]);

  const cats = useMemo(() => {
    const used = new Set(owned.map((b) => b.category).filter(Boolean) as string[]);
    return CATEGORIES.filter((c) => used.has(c.id));
  }, [owned]);

  const shown = owned.filter((b) => (tier == null || b.tier === tier) && (cat == null || b.category === cat));
  const pct = (n: number) => (owned.length ? Math.round((n / owned.length) * 100) : 0);

  if (!owned.length) {
    return <p className="text-sm text-muted">该卡暂无已收录徽章。</p>;
  }

  return (
    <div className="space-y-4">
      {/* 统计条 */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {[
          { label: "徽章总数", n: owned.length, color: "#F1F5F9", tier: null as number | null },
          ...LEVELS.filter((l) => counts[l.tier]).map((l) => ({
            label: l.name_zh, n: counts[l.tier], color: l.color, tier: l.tier as number | null,
          })),
        ].map((s) => (
          <div key={s.label} className="rounded-lg border border-court-600 bg-court-900/50 px-2 py-1.5">
            <p className="text-[10px] text-muted">{s.label}</p>
            <p className="font-mono text-base font-bold leading-tight" style={{ color: s.color }}>{s.n}</p>
            {s.tier != null && <p className="text-[9px] text-slate-600">{pct(s.n)}%</p>}
          </div>
        ))}
      </div>

      {/* 等级筛选 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-muted">等级</span>
        <button onClick={() => setTier(null)}
          className={`rounded-md border px-2 py-1 text-[11px] ${tier == null ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400"}`}>
          全部 {owned.length}
        </button>
        {LEVELS.map((l) => {
          const n = counts[l.tier] ?? 0;
          if (!n) return null;
          return (
            <button key={l.tier} onClick={() => setTier(tier === l.tier ? null : l.tier)}
              className="rounded-md border px-2 py-1 text-[11px] transition"
              style={{
                borderColor: tier === l.tier ? l.color : "rgba(41,57,77,1)",
                background: tier === l.tier ? `${l.color}22` : "transparent",
                color: l.color,
              }}>
              {l.name_zh} {n}
            </button>
          );
        })}
      </div>

      {/* 分类筛选 */}
      {cats.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted">分类</span>
          <button onClick={() => setCat(null)}
            className={`rounded-md border px-2 py-1 text-[11px] ${cat == null ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400"}`}>
            全部
          </button>
          {cats.map((c) => {
            const n = owned.filter((b) => b.category === c.id).length;
            return (
              <button key={c.id} onClick={() => setCat(cat === c.id ? null : c.id)}
                className={`rounded-md border px-2 py-1 text-[11px] ${cat === c.id ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400 hover:text-ink"}`}>
                {c.name_zh} {n}
              </button>
            );
          })}
        </div>
      )}

      {/* 图标墙：桌面 6 列 / 手机 3 列 */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {shown.map((b) => {
          const lv = levelOf(b.tier);
          return (
            <button key={b.slug} onClick={() => setOpen(b)} title={`${b.zh} · ${lv?.name_zh ?? ""}`}
              className="flex flex-col items-center gap-1 rounded-lg border border-court-600 bg-court-900/40 p-2 text-center transition hover:border-slate-500 hover:bg-court-800/60">
              <BadgeIcon badgeId={b.slug} tier={b.tier} name={b.zh} />
              <span className="line-clamp-2 min-h-[1.6rem] w-full break-words text-[10px] leading-tight text-ink/90">{b.zh}</span>
              {lv && (
                <span className="rounded border px-1 py-0.5 text-[9px] font-bold leading-none"
                  style={{ color: lv.color, background: `${lv.color}22`, borderColor: `${lv.color}55` }}>
                  {lv.name_zh}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {shown.length === 0 && <p className="py-6 text-center text-sm text-muted">当前筛选下没有徽章</p>}

      {/* 详情弹窗 */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4" onClick={() => setOpen(null)}>
          <div className="w-full max-w-sm rounded-2xl border border-court-600 bg-court-800 p-4"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <BadgeIcon badgeId={open.slug} tier={open.tier} name={open.zh} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold leading-tight text-ink">{open.zh}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{open.en}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                  {levelOf(open.tier) && (
                    <span className="rounded px-1.5 py-0.5 font-bold"
                      style={{ color: levelOf(open.tier)!.color, background: `${levelOf(open.tier)!.color}1A` }}>
                      {levelOf(open.tier)!.name_zh}
                    </span>
                  )}
                  {open.categoryZh && (
                    <span className="rounded bg-court-700/70 px-1.5 py-0.5 text-slate-300">{open.categoryZh}</span>
                  )}
                </div>
              </div>
            </div>
            <p className="mt-3 border-t border-court-600 pt-3 text-xs leading-5 text-slate-300">
              {open.desc || "该徽章暂无中文效果说明。"}
            </p>
            <button onClick={() => setOpen(null)}
              className="mt-3 w-full rounded-lg border border-court-600 py-1.5 text-xs text-slate-400 hover:text-ink">
              关闭
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
