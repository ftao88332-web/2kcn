"use client";

import { AlertTriangle, Clock3, Inbox, Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";

/** 统一加载态：只表示「还在读」，绝不夹带「暂无数据」文案。 */
export function LoadingState({
  label = "正在加载…",
  rows = 3,
  compact = false,
}: {
  label?: string;
  rows?: number;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-muted" role="status" aria-live="polite">
        <Loader2 size={14} className="animate-spin" />
        {label}
      </div>
    );
  }
  return (
    <div className="space-y-2" role="status" aria-live="polite" aria-busy="true">
      <div className="flex items-center justify-center gap-2 py-3 text-[12px] text-muted">
        <Loader2 size={14} className="animate-spin" />
        {label}
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="sk-skeleton h-9 w-full" style={{ opacity: 1 - i * 0.18 }} />
      ))}
    </div>
  );
}

/** 统一空态：只有「请求成功且确实是 0 条」时才出现。 */
export function EmptyState({
  title = "没有数据",
  description,
  action,
  icon,
}: {
  title?: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="sk-state">
      <span className="grid h-9 w-9 place-items-center rounded-full border border-court-600 bg-court-900/60 text-slate-500">
        {icon ?? <Inbox size={16} />}
      </span>
      <p className="text-[13px] font-medium text-ink/90">{title}</p>
      {description && <p className="max-w-md text-[11px] leading-5 text-slate-500">{description}</p>}
      {action}
    </div>
  );
}

/** 统一错误态：说明原因 + 明确的「重试」。 */
export function ErrorState({
  title = "数据读取失败",
  detail,
  onRetry,
  retrying,
}: {
  title?: string;
  detail?: string | null;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div className="sk-state border-danger/30 bg-danger/[0.06]" role="alert">
      <span className="grid h-9 w-9 place-items-center rounded-full border border-danger/30 bg-danger/10 text-danger">
        <AlertTriangle size={16} />
      </span>
      <p className="text-[13px] font-medium text-ink/90">{title}</p>
      {detail && <p className="max-w-md break-words text-[11px] leading-5 text-danger/90">{detail}</p>}
      {onRetry && (
        <button type="button" onClick={onRetry} disabled={retrying} className="sk-btn sk-btn-sm mt-1">
          <RefreshCw size={12} className={retrying ? "animate-spin" : ""} />
          {retrying ? "重试中…" : "重试"}
        </button>
      )}
    </div>
  );
}

/** 数据陈旧提示：行情 / 成交库超过预期时间没有更新时挂在顶部。 */
export function StaleDataState({
  children,
  age,
}: {
  children: ReactNode;
  age?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-warning/30 bg-warning/[0.07] px-2.5 py-1.5 text-[11px] text-warning">
      <Clock3 size={12} />
      <span>{children}</span>
      {age && <span className="font-mono text-[10px] text-warning/80">{age}</span>}
    </div>
  );
}

/** 部分数据缺失提示：不把缺失当成 0，明确告诉用户缺了多少。 */
export function PartialDataState({
  children,
  tone = "warning",
}: {
  children: ReactNode;
  tone?: "warning" | "muted";
}) {
  const cls =
    tone === "warning"
      ? "border-warning/30 bg-warning/[0.07] text-warning"
      : "border-court-600 bg-court-900/40 text-muted";
  return (
    <p className={`rounded-lg border px-2.5 py-1.5 text-[11px] leading-5 ${cls}`} role="status">
      {children}
    </p>
  );
}
