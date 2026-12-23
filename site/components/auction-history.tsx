"use client";

/** 拍卖成交历史（Cloudflare Worker + D1）——详情页面板
 *
 * 只展示 D1 里逐笔追加的真实成交，字段与接口语义不动；
 * 平台（主机/PC）× 时间窗（24h/7d）独立切换，每次切换都取消上一次未完成的请求。
 *
 * 数据状态严格分开：
 *   Loading → 请求进行中，不做任何空态判断
 *   Error   → 请求失败，给错误原因 + 重试（绝不落到「暂无成交」）
 *   Empty   → 成功但当前端当前窗口 0 笔；同时用另一端计数区分 Partial
 *   Stale   → 成交库 last_sync 超过 60 分钟（只影响提示，不隐藏已有成交）
 */

import { useCallback, useEffect, useState } from "react";
import {
  fetchCardHistory, fetchCardStats, fetchCardStatsBoth, fetchHealth,
  type CardStatsBlock, type Health, type HistoryPage, type SaleRow,
} from "@/lib/history-api";
import { EmptyState, ErrorState, LoadingState, PartialDataState } from "@/components/states";
import HistoryToolbar, {
  SYNC_STALE_MS, WINDOWS, type Plat, type Win,
} from "@/components/player/history-toolbar";
import HistoryStats from "@/components/player/history-stats";
import HistoryTable from "@/components/player/history-table";

const otherOf = (p: Plat): Plat => (p === "pc" ? "consoles" : "pc");
const OTHER_NAME: Record<Plat, string> = { consoles: "PC 端", pc: "主机端" };

export function AuctionHistoryPanel({ cardId }: { cardId: number | string }) {
  const [plat, setPlat] = useState<Plat>("consoles");
  const [win, setWin] = useState<Win>("24h");
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [stats, setStats] = useState<CardStatsBlock | null>(null);
  const [otherStats, setOtherStats] = useState<CardStatsBlock | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const winHours = WINDOWS.find((w) => w.key === win)!.hours;

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError(null);
    setMoreError(null);
    setRows([]);
    setPage(null);

    /** 两端的统计一次取回；老 Worker 不认 platform=both 时退回两次单端请求 */
    const loadStats = async (): Promise<[CardStatsBlock | null, CardStatsBlock | null]> => {
      const both = await fetchCardStatsBoth(cardId, { window: win }, ctl.signal);
      if (both.ok && both.data.both) {
        return [both.data.both[plat], both.data.both[otherOf(plat)]];
      }
      const from = Math.floor(Date.now() / 1000) - winHours * 3600;
      const [mine, other] = await Promise.all([
        fetchCardStats(cardId, { platform: plat, date_from: from }, ctl.signal),
        // 旧的 stats 会按 platform 过滤，另一端必须单独取，否则会被误读成"另一端 0 笔"
        fetchCardStats(cardId, { platform: otherOf(plat), date_from: from }, ctl.signal),
      ]);
      return [mine.ok ? mine.data : null, other.ok ? other.data : null];
    };

    Promise.all([
      // window 而不是 date_from：URL 稳定，边缘缓存才命中得了
      fetchCardHistory(cardId, { platform: plat, window: win, page_size: 20, sort: "time_desc" }, ctl.signal),
      loadStats(),
      fetchHealth(ctl.signal),
    ]).then(([h, [s, so], hl]) => {
      if (ctl.signal.aborted) return;
      if (hl.ok) setHealth(hl.data);
      setStats(s);
      setOtherStats(so);
      if (h.ok) {
        setRows(h.data.items);
        setPage(h.data);
      } else {
        setRows([]);
        setPage(null);
        setError(h.error);
      }
      setLoading(false);
    }).catch(() => {
      if (ctl.signal.aborted) return;
      setLoading(false);
    });

    return () => ctl.abort();   // 切端 / 切窗口 / 卸载都取消在途请求
  }, [cardId, plat, win, winHours, reload]);

  const loadMore = useCallback(async () => {
    if (!page?.has_more || more || loading) return;
    setMore(true);
    setMoreError(null);
    const r = await fetchCardHistory(cardId, {
      platform: plat, window: win, page_size: 20, cursor: page.next_cursor, sort: "time_desc",
    });
    if (r.ok) {
      setRows((p) => [...p, ...r.data.items]);
      setPage(r.data);
    } else {
      setMoreError(r.error);
    }
    setMore(false);
  }, [cardId, page, plat, win, more, loading]);

  const winLabel = WINDOWS.find((w) => w.key === win)!.label;
  const syncStale = Boolean(health?.last_sync) && Date.now() - (health!.last_sync as number) * 1000 > SYNC_STALE_MS;
  const otherSales = otherStats?.by_platform?.find((x) => x.platform === otherOf(plat))?.sales ?? 0;
  const empty = !loading && !error && rows.length === 0;

  return (
    <div className="space-y-3">
      <HistoryToolbar
        plat={plat} win={win}
        onPlat={setPlat} onWin={setWin}
        syncAt={health?.last_sync ?? null}
        syncStale={syncStale}
      />

      {stats && <HistoryStats stats={stats} otherStats={otherStats} winLabel={winLabel} plat={plat} />}

      {loading ? (
        <LoadingState label="正在读取成交记录…" compact />
      ) : error ? (
        <ErrorState title="成交记录读取失败" detail={error} onRetry={() => setReload((n) => n + 1)} />
      ) : empty ? (
        <div className="space-y-2">
          {otherSales > 0 && (
            <PartialDataState>
              {OTHER_NAME[plat]} 在{winLabel}有 <b>{otherSales}</b> 笔成交，当前端（{plat === "pc" ? "PC 端" : "主机端"}）没有；这属于单端缺数据，不是成交库没数据。
            </PartialDataState>
          )}
          <EmptyState
            title={`${winLabel}暂无成交`}
            description={
              otherSales > 0
                ? `切到「${OTHER_NAME[plat]}」可以看到 ${otherSales} 笔真实成交。`
                : win === "24h"
                  ? "扩到「近 7 天」再查一次，或稍后回来刷新。"
                  : "这一周内该端确实没有成交记录。"
            }
            action={
              otherSales > 0 ? (
                <button type="button" className="sk-btn sk-btn-sm" onClick={() => setPlat(otherOf(plat))}>
                  切到「{OTHER_NAME[plat]}」
                </button>
              ) : win === "24h" ? (
                <button type="button" className="sk-btn sk-btn-sm" onClick={() => setWin("7d")}>改成近 7 天</button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <HistoryTable
          rows={rows}
          hasMore={Boolean(page?.has_more)}
          loadingMore={more}
          onMore={loadMore}
          error={moreError}
        />
      )}

      <p className="text-[10px] leading-relaxed text-slate-500">
        徽章按档位显示：<span className="text-violet-300">名人堂</span> / <span className="text-amber-300">传奇</span> / <span className="text-yellow-300">黄金</span>。
        2KDB 只回徽章数字 id，能确定档位，不能确定具体是哪一枚徽章。
      </p>
    </div>
  );
}
