"use client";

import { Search } from "lucide-react";
import SearchSuggest from "@/components/search-suggest";
import type { QueryCard } from "@/lib/services/cards";

/** 统一搜索框：卡库 / 比较 / 阵容 / 弹窗都用它，保证输入框、图标、面板宽度一致。 */
export default function PlayerSearch({
  value,
  onChange,
  placeholder = "搜索球员 / 球队 / 系列",
  size = "md",
  autoFocus,
  results,
  onPick,
  showAllLink = false,
  emptyHint,
  className = "",
  panelWidth = 420,
  panelAlign = "left",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  size?: "sm" | "md" | "lg";
  autoFocus?: boolean;
  results?: (q: string) => QueryCard[];
  onPick?: (c: QueryCard) => void;
  showAllLink?: boolean;
  emptyHint?: string;
  className?: string;
  panelWidth?: number;
  panelAlign?: "left" | "right";
}) {
  const pad = size === "lg" ? "py-2.5 pl-10 pr-3 text-sm" : size === "sm" ? "py-1.5 pl-8 pr-2.5 text-xs" : "py-2 pl-9 pr-3 text-sm";
  const icon = size === "sm" ? 13 : 15;
  const iconLeft = size === "sm" ? "left-2.5" : "left-3";

  return (
    <div className={`relative ${className}`}>
      <Search size={icon} className={`pointer-events-none absolute ${iconLeft} top-1/2 z-10 -translate-y-1/2 text-slate-500`} />
      <SearchSuggest
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        autoFocus={autoFocus}
        results={results}
        onPick={onPick}
        showAllLink={showAllLink}
        emptyHint={emptyHint}
        wrapperClassName="relative w-full"
        panelWidth={panelWidth}
        panelAlign={panelAlign}
        inputClassName={`sk-input ${pad}`}
      />
    </div>
  );
}
