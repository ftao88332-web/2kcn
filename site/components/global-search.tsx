"use client";

import { useState } from "react";
import SearchSuggest from "@/components/search-suggest";

/** 顶栏 / 首页搜索：统一走带卡图的下拉建议面板 */
export default function GlobalSearch({
  placeholder = "搜索球员 / 球队 / 系列",
  variant = "header",
}: {
  placeholder?: string;
  variant?: "header" | "hero";
 }) {
  const [q, setQ] = useState("");
  const hero = variant === "hero";
  return (
    <SearchSuggest
      value={q}
      onChange={setQ}
      placeholder={placeholder}
      max={8}
      wrapperClassName="relative w-full"
      inputClassName={
        hero
          ? "w-full rounded-xl border border-court-600 bg-court-900/80 px-4 py-2.5 text-sm text-ink outline-none placeholder:text-slate-500 focus:border-accent/60"
          : "w-full rounded-lg border border-court-600 bg-court-900/80 px-3 py-1.5 text-xs text-ink outline-none placeholder:text-slate-500 focus:border-accent/60"
      }
      panelWidth={hero ? 460 : 380}
      panelAlign={hero ? "left" : "right"}
    />
  );
}
