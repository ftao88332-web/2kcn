"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";

export type SortDir = "asc" | "desc";

export type Column<T> = {
  key: string;
  label: ReactNode;
  /** 单元格内容 */
  render: (row: T, index: number) => ReactNode;
  /** 排序取值；不提供则这一列不可排序 */
  sortValue?: (row: T) => number | string | null;
  align?: "left" | "right" | "center";
  width?: string;
  /** 表头附注（如单位） */
  hint?: string;
  tdClassName?: string;
};

/** 全站统一表格：统一表头 / 行高 / 悬停 / 排序 / 分页 / 移动端横向滚动。
 *  - 受控排序：传 sortKey + sortDir + onSort（页面自己维护，如卡库）
 *  - 非受控排序：不传 onSort，组件内部排序
 *  - pagination=false 时不显示分页（配合「加载更多」使用） */
export default function DataTable<T>({
  rows,
  columns,
  rowKey,
  minWidth = 720,
  pageSize = 20,
  pagination = true,
  initialSortKey,
  initialSortDir = "desc",
  sortKey: sortKeyProp,
  sortDir: sortDirProp,
  onSort,
  empty,
  caption,
  footer,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  minWidth?: number;
  pageSize?: number;
  pagination?: boolean;
  initialSortKey?: string;
  initialSortDir?: SortDir;
  sortKey?: string;
  sortDir?: SortDir;
  onSort?: (key: string, dir: SortDir) => void;
  empty?: ReactNode;
  caption?: ReactNode;
  footer?: ReactNode;
}) {
  const [innerKey, setInnerKey] = useState<string | null>(initialSortKey ?? null);
  const [innerDir, setInnerDir] = useState<SortDir>(initialSortDir);
  const [page, setPage] = useState(1);

  const controlled = typeof onSort === "function";
  const activeKey = controlled ? sortKeyProp ?? null : innerKey;
  const activeDir = controlled ? sortDirProp ?? "desc" : innerDir;

  const sorted = useMemo(() => {
    if (controlled || !activeKey) return rows;
    const col = columns.find((c) => c.key === activeKey);
    if (!col?.sortValue) return rows;
    const dir = activeDir === "asc" ? 1 : -1;
    return rows.slice().sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; // 无数据恒排最后，升序降序都一样
      if (vb == null) return -1;
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va).localeCompare(String(vb)) * dir;
    });
  }, [rows, columns, activeKey, activeDir, controlled]);

  const total = sorted.length;
  const pages = pagination ? Math.max(1, Math.ceil(total / pageSize)) : 1;
  const safePage = Math.min(page, pages);

  useEffect(() => setPage(1), [total, activeKey, activeDir, pagination, pageSize]);

  const view = pagination ? sorted.slice((safePage - 1) * pageSize, safePage * pageSize) : sorted;

  const toggle = (col: Column<T>) => {
    if (!col.sortValue) return;
    const nextDir: SortDir = activeKey === col.key ? (activeDir === "desc" ? "asc" : "desc") : "desc";
    if (controlled) onSort!(col.key, nextDir);
    else {
      setInnerKey(col.key);
      setInnerDir(nextDir);
    }
  };

  if (!rows.length && empty) return <>{empty}</>;

  return (
    <div className="space-y-2">
      <div className="sk-table-wrap">
        <table className="w-full border-collapse text-sm" style={{ minWidth }}>
          {caption && <caption className="px-3 py-2 text-left text-[11px] text-muted">{caption}</caption>}
          <thead className="bg-court-800">
            <tr>
              {columns.map((c) => {
                const on = activeKey === c.key;
                const align = c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left";
                return (
                  <th
                    key={c.key}
                    scope="col"
                    style={c.width ? { width: c.width } : undefined}
                    className={`sk-th ${align} ${c.sortValue ? "cursor-pointer select-none hover:text-ink" : ""}`}
                    aria-sort={on ? (activeDir === "asc" ? "ascending" : "descending") : "none"}
                    onClick={() => toggle(c)}
                  >
                    <span className={`inline-flex items-center gap-1 ${c.align === "right" ? "flex-row-reverse" : ""}`}>
                      {c.label}
                      {c.sortValue && (
                        <span className={on ? "text-accent" : "text-slate-600"}>
                          {on && activeDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />}
                        </span>
                      )}
                    </span>
                    {c.hint && <span className="ml-1 text-[9px] font-normal normal-case text-slate-600">{c.hint}</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {view.map((row, i) => (
              <tr key={rowKey(row)} className="sk-tr">
                {columns.map((c) => {
                  const align = c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left";
                  return (
                    <td key={c.key} className={`sk-td ${align} ${c.tdClassName ?? ""}`}>
                      {c.render(row, i)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(pagination && total > pageSize) || footer ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] text-muted">
          {pagination && total > pageSize && (
            <>
              <span className="font-mono">
                {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, total)} / {total}
              </span>
              <div className="ml-auto flex items-center gap-1">
                <button type="button" className="sk-btn sk-btn-sm" disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="上一页">
                  <ChevronLeft size={13} /> 上一页
                </button>
                <span className="px-1 font-mono">
                  {safePage} / {pages}
                </span>
                <button type="button" className="sk-btn sk-btn-sm" disabled={safePage >= pages}
                  onClick={() => setPage((p) => Math.min(pages, p + 1))} aria-label="下一页">
                  下一页 <ChevronRight size={13} />
                </button>
              </div>
            </>
          )}
          {footer}
        </div>
      ) : null}
    </div>
  );
}
