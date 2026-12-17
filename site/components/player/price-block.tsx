"use client";

/** 当前行情价（主机 / PC 两个池）——只读 prices.json，绝不拿成交价冒充。
 *  四种状态严格区分：正常 / 滞后 / 陈旧 / 无价格数据。 */

import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { fmtMt } from "@/lib/core";
import { usePrices } from "@/lib/use-prices";

const LAG_MS = 30 * 60_000;
const STALE_MS = 6 * 60 * 60_000;

function parseUtc(iso: string): number {
  return new Date(iso.endsWith("Z") ? iso : iso + "Z").getTime();
}

export function priceAgeStatus(ts: string | undefined): "normal" | "lag" | "stale" | "none" {
  if (!ts) return "none";
  const age = Math.max(0, Date.now() - parseUtc(ts));
  if (age >= STALE_MS) return "stale";
  if (age >= LAG_MS) return "lag";
  return "normal";
}

const STATUS_TEXT: Record<"normal" | "lag" | "stale" | "none", string> = {
  normal: "正常",
  lag: "滞后",
  stale: "陈旧",
  none: "无数据",
};

export function PriceStatusPill({ status, className = "" }: {
  status: "normal" | "lag" | "stale" | "none";
  className?: string;
}) {
  const tone =
    status === "normal" ? "border-gain/40 bg-gain/10 text-gain"
      : status === "lag" ? "border-warning/40 bg-warning/10 text-warning"
        : status === "stale" ? "border-danger/40 bg-danger/10 text-danger"
          : "border-court-600 bg-court-900/50 text-muted";
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${tone} ${className}`}>
      <Clock3 size={10} />
      行情{STATUS_TEXT[status]}
    </span>
  );
}

export default function PriceBlock({ cardId, className = "" }: { cardId: number | string; className?: string }) {
  const { doc } = usePrices();
  const [, setTick] = useState(0);

  // 页面停留时每分钟重算一次快照新旧，避免长时间开着文案过期
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const entry = doc?.cards?.[String(cardId)];
  const co = entry?.co ?? null;
  const pc = entry?.pc ?? null;
  const hasAny = co != null || pc != null;
  const status = hasAny ? priceAgeStatus(doc?.ts) : "none";
  const abs = doc?.ts ? new Date(parseUtc(doc.ts)).toLocaleString("zh-CN", { hour12: false }) : "";

  return (
    <div className={`rounded-xl border border-court-600 bg-court-900/40 px-3 py-2.5 ${className}`}>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-[10px] font-bold uppercase tracking-widest text-muted">当前行情</span>
        <PriceStatusPill status={status} />
        {doc?.ts && <span className="ml-auto font-mono text-[10px] text-slate-500">快照 {abs}</span>}
      </div>
      {hasAny ? (
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: "主机", value: co, cls: "text-gain" },
            { label: "PC", value: pc, cls: "text-accent" },
          ].map((p) => (
            <div key={p.label} className="min-w-0 rounded-lg border border-court-600/70 bg-court-800/60 px-2 py-1.5">
              <p className="text-[10px] text-muted">{p.label}均价</p>
              <p className={`mt-0.5 truncate font-mono text-sm font-medium ${p.value != null ? p.cls : "text-slate-600"}`}>
                {p.value != null ? fmtMt(p.value) : "—"}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-muted">
          这张卡在最近一次行情快照里没有价格记录（两个池都没有），不拿成交价代替。
        </p>
      )}
      {status === "stale" && (
        <p className="mt-1.5 text-[10px] leading-4 text-danger/90">
          行情快照已超过 6 小时没更新，价格仅作参考；下方成交历史仍按真实入库时间展示。
        </p>
      )}
      {status === "lag" && (
        <p className="mt-1.5 text-[10px] leading-4 text-warning/90">
          行情快照超过 30 分钟未更新，价格可能已变动。
        </p>
      )}
    </div>
  );
}
