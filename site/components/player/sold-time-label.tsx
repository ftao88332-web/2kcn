"use client";

/** 成交时间：以绝对时间为主（表格里不会因为「几小时前」看不出真实日期），
 *  相对时间只作次要提示；sold_at 是秒级 Unix 时间戳。 */

import { relativeBy } from "@/lib/core";

const pad = (n: number) => String(n).padStart(2, "0");

export function soldAtText(ts: number | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function soldAtFull(ts: number | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  return `${soldAtText(ts)}:${pad(d.getSeconds())}`;
}

export default function SoldTimeLabel({
  ts,
  relative = true,
  className = "",
}: {
  ts: number | null | undefined;
  /** 是否在绝对时间下面再挂一行「几小时前」 */
  relative?: boolean;
  className?: string;
}) {
  if (!ts) return <span className="text-muted">—</span>;
  const iso = new Date(ts * 1000).toISOString();
  return (
    <span className={`inline-flex flex-col leading-tight ${className}`} title={`成交时间：${soldAtFull(ts)}`}>
      <span className="whitespace-nowrap font-mono text-[11px] text-ink/90">{soldAtText(ts)}</span>
      {relative && <span className="text-[10px] text-slate-500">{relativeBy(iso)}</span>}
    </span>
  );
}
