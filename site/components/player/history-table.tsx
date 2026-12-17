"use client";

/** 成交记录表：桌面用统一 DataTable（不排序，保持服务器 time_desc 的原始顺序），
 *  手机用紧凑卡片，避免横向挤压。成交 ID 不占列，放进「复制」操作。 */

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { fmtMt, fmtNum } from "@/lib/core";
import { badgeTiers, type SaleRow } from "@/lib/history-api";
import DataTable, { type Column } from "@/components/data-table";
import SoldTimeLabel from "@/components/player/sold-time-label";

const platName = (p: string) => (p === "pc" ? "PC" : "主机");

function CopyId({ id }: { id: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      title={`成交 ID：${id}（点击复制）`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(id);
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        } catch {
          setDone(false);
        }
      }}
      className="inline-flex items-center gap-1 rounded-md border border-court-600 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 transition hover:border-accent/50 hover:text-accent"
    >
      {done ? <Check size={10} /> : <Copy size={10} />}
      {done ? "已复制" : `${id.slice(0, 6)}…${id.slice(-4)}`}
    </button>
  );
}

function BadgeCell({ row }: { row: SaleRow }) {
  const tiers = badgeTiers(row);
  if (!tiers.length) return <span className="text-muted">—</span>;
  const total = tiers.reduce((n, t) => n + t.count, 0);
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
      {tiers.map((t) => (
        <span key={t.key} className={`inline-flex items-baseline gap-0.5 ${t.cls}`}>
          <span className="font-bold">{t.count}</span>
          <span className="text-[10px]">{t.label}</span>
        </span>
      ))}
      <span className="text-[10px] text-slate-500">共 {total} 枚</span>
    </span>
  );
}

export default function HistoryTable({
  rows, hasMore, loadingMore, onMore, error,
}: {
  rows: SaleRow[];
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  error?: string | null;
}) {
  const columns: Column<SaleRow>[] = [
    {
      key: "sold_at", label: "成交时间", width: "120px",
      render: (r) => <SoldTimeLabel ts={r.sold_at} />,
    },
    {
      key: "price", label: "成交价", align: "right", width: "104px",
      render: (r) => <span className="font-medium text-gain">{fmtMt(r.sold_price)}</span>,
    },
    {
      key: "buyout", label: "一口价", align: "right", width: "96px",
      render: (r) => <span className="text-xs text-slate-300">{r.buyout_value ? fmtMt(r.buyout_value) : "—"}</span>,
    },
    {
      key: "bids", label: "竞标", align: "right", width: "72px",
      render: (r) => <span className="text-xs text-muted">{fmtNum(r.bid_count)}</span>,
    },
    {
      key: "badges", label: "徽章（等级 / 数量）", width: "180px",
      render: (r) => <BadgeCell row={r} />,
    },
    {
      key: "plat", label: "平台", align: "right", width: "64px",
      render: (r) => <span className="text-[11px] text-muted">{platName(r.platform)}</span>,
    },
    {
      key: "id", label: "成交 ID", align: "right", width: "108px",
      render: (r) => <CopyId id={r.sale_id} />,
    },
  ];

  const more = hasMore ? (
    <button
      type="button"
      onClick={onMore}
      disabled={loadingMore}
      className="sk-btn sk-btn-sm w-full"
    >
      {loadingMore ? "加载中…" : "加载更多成交"}
    </button>
  ) : null;

  return (
    <>
      {/* 桌面 / 平板 */}
      <div className="hidden sm:block">
        <DataTable<SaleRow>
          rows={rows}
          columns={columns}
          rowKey={(r) => `${r.source_pool}-${r.sale_id}`}
          pagination={false}
          minWidth={860}
          footer={more}
          caption={error ? <span className="text-danger">加载更多失败：{error}</span> : null}
        />
      </div>

      {/* 手机：卡片式记录 */}
      <div className="space-y-2 sm:hidden">
        {rows.map((r) => (
          <div key={`${r.source_pool}-${r.sale_id}`} className="rounded-xl border border-court-600 bg-court-800 px-3 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-sm font-medium text-gain">{fmtMt(r.sold_price)}</span>
              <SoldTimeLabel ts={r.sold_at} />
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[11px] text-muted">
              <span>一口价 <b className="text-slate-300">{r.buyout_value ? fmtMt(r.buyout_value) : "—"}</b></span>
              <span>竞标 <b className="text-slate-300">{fmtNum(r.bid_count)}</b></span>
              <span>{platName(r.platform)}</span>
              <span className="ml-auto"><CopyId id={r.sale_id} /></span>
            </div>
            <div className="mt-1 text-[11px]"><BadgeCell row={r} /></div>
          </div>
        ))}
        {more && <div className="pt-1">{more}</div>}
        {error && <p className="text-[11px] text-danger">加载更多失败：{error}</p>}
      </div>
    </>
  );
}
