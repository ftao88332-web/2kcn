"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { withBase } from "@/lib/core";
import { quickSearch, positionsOf, type QueryCard } from "@/lib/services/cards";
import { TIER_CN, TIER_COLOR } from "@/lib/i18n";

/** 全站统一搜索框：输入即弹出带卡图的建议面板（浮在页面之上，不推移内容）。
 *  - 默认点击结果跳球员详情页；传 onPick 可接管（比较器/阵容等）
 *  - 传 results 可自定义候选集合
 */
export default function SearchSuggest({
  value,
  onChange,
  placeholder = "搜索球员 / 球队 / 系列",
  autoFocus,
  max = 8,
  results,
  onPick,
  showAllLink = true,
  emptyHint = "没有匹配的球员卡，换个名字或球队试试",
  wrapperClassName = "relative w-full",
  inputClassName = "w-full rounded-lg border border-court-600 bg-court-900 px-3 py-2 text-sm text-ink outline-none placeholder:text-slate-500 focus:border-accent/60",
  panelWidth,
  panelAlign = "left",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  max?: number;
  results?: (q: string) => QueryCard[];
  onPick?: (c: QueryCard) => void;
  showAllLink?: boolean;
  emptyHint?: string;
  wrapperClassName?: string;
  inputClassName?: string;
  panelWidth?: number;
  panelAlign?: "left" | "right";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  const q = value.trim();
  const list = useMemo(() => {
    if (!q) return [];
    return results ? results(q).slice(0, max) : quickSearch(q, max);
  }, [q, results, max]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const pick = (c: QueryCard) => {
    setOpen(false);
    if (onPick) onPick(c);
    else router.push(`/player/${c.id}/`);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, list.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { if (list[active]) { e.preventDefault(); pick(list[active]); } }
    else if (e.key === "Escape") setOpen(false);
  };

  return (
    <div ref={box} className={wrapperClassName}>
      <input
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        placeholder={placeholder}
        className={inputClassName}
        aria-autocomplete="list"
      />

      {open && q.length > 0 && (
        <div
          style={panelWidth ? { width: Math.min(panelWidth, typeof window !== "undefined" ? window.innerWidth - 24 : panelWidth) } : undefined}
          className={`absolute top-full z-50 mt-1.5 max-w-[92vw] overflow-hidden rounded-xl border border-court-600 bg-court-800 shadow-2xl shadow-black/60 ${
            panelAlign === "right" ? "right-0" : "left-0"
          } ${panelWidth ? "" : "w-full"}`}
        >
          {list.length > 0 ? (
            <ul className="max-h-[min(60vh,24rem)] overflow-auto py-1">
              {list.map((c, i) => (
                <li key={c.id}>
                  <button
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(c)}
                    className={`flex w-full items-center gap-2.5 px-2 py-1.5 text-left transition ${i === active ? "bg-court-700" : "hover:bg-court-700/70"}`}
                  >
                    {c.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={withBase(c.image)} alt="" className="h-[64px] w-12 shrink-0 rounded object-cover object-top" />
                    ) : (
                      <span className="grid h-[64px] w-12 shrink-0 place-items-center rounded bg-court-900 text-[10px] text-slate-600">无图</span>
                    )}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-sm font-semibold text-ink">{c.name}</span>
                        <span className="shrink-0 font-mono text-sm font-black text-accent">{c.overall ?? "—"}</span>
                      </span>
                      <span className="truncate text-[11px] text-slate-400">
                        {positionsOf(c).join(" / ")}
                        {c.team ? ` · ${c.team}` : ""}
                        {c.version ? ` · ${c.version}` : ""}
                      </span>
                      {(c.collection || c.released_at) && (
                        <span className="truncate text-[10px] text-slate-500">
                          {c.collection ?? ""}
                          {c.released_at ? ` · ${c.released_at.slice(0, 10)}` : ""}
                        </span>
                      )}
                    </span>
                    {c.tier != null && (
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                        style={{ color: TIER_COLOR[c.tier] ?? "#94A3B8", background: `${TIER_COLOR[c.tier] ?? "#94A3B8"}1a` }}
                      >
                        {TIER_CN[c.tier] ?? "—"}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-4 text-center text-xs text-slate-500">{emptyHint}</p>
          )}

          {showAllLink && (
            <Link
              href={`/players/?q=${encodeURIComponent(q)}`}
              onClick={() => setOpen(false)}
              className="block border-t border-court-600 bg-court-900/60 px-3 py-2 text-[11px] text-slate-400 hover:text-accent"
            >
              在球员卡库里查看「{q}」的全部结果 →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
