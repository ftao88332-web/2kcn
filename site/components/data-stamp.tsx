"use client";

/** 全站行情快照时间戳：只读 prices.json 的 doc.ts（采集端生成时间），
 *  不用页面访问时间，也不拿成交库的时间冒充。
 *  采集端每分钟一轮，所以超过 30 分钟算滞后，超过 6 小时算陈旧，都显式标出来。 */

import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { relativeBy } from "@/lib/core";
import { usePrices } from "@/lib/use-prices";

/** 行情滞后阈值：采集端每分钟一轮，半小时没更新说明链路卡住 */
const LAG_MS = 30 * 60_000;
/** 行情陈旧阈值：超过 6 小时基本可以确认采集停摆 */
const STALE_MS = 6 * 60 * 60_000;

function parseUtc(iso: string): number {
  return new Date(iso.endsWith("Z") ? iso : iso + "Z").getTime();
}

export default function DataStamp({ className = "" }: { className?: string }) {
  const { doc } = usePrices();
  const [, setTick] = useState(0);

  // 页面停留时每分钟重算一次"多久之前"，避免长时间开着变成过期文案
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  if (!doc?.ts) return null;

  const at = parseUtc(doc.ts);
  const age = Math.max(0, Date.now() - at);
  const abs = new Date(at).toLocaleString("zh-CN", { hour12: false });
  const rel = relativeBy(doc.ts);

  if (age >= STALE_MS) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[11px] text-warning ${className}`}
        title={`行情快照生成时间：${abs}`}
        role="status"
      >
        <Clock3 size={11} />
        行情陈旧 · {rel}
      </span>
    );
  }

  if (age >= LAG_MS) {
    return (
      <span
        className={`inline-flex items-center gap-1 text-[11px] text-warning/90 ${className}`}
        title={`行情快照生成时间：${abs}`}
        role="status"
      >
        <Clock3 size={11} />
        行情快照 {rel} · 滞后
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] text-slate-500 ${className}`}
      title={`行情快照生成时间：${abs}`}
    >
      行情快照 {rel}
    </span>
  );
}
