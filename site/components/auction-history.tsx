"use client";

/** 拍卖成交历史（Cloudflare Worker + D1）
 *
 * 只展示 D1 里逐笔追加的真实成交（只追加不删除，幂等去重）。
 * 详情页按「主机端 / PC 端」和「24 小时 / 7 天」独立切换。
 * 徽章只展示档位计数（名人堂 / 传奇 / 黄金 / 未识别），不伪造徽章名。
 *
 * 三态严格分开：加载中 / 暂无成交 / 请求失败（可重试），
 * 并单独展示成交库的「数据同步至」，不拿 prices.json 的时间戳冒充。
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { fmtMt, fmtNum } from "@/lib/core";
import { rarity } from "@/lib/i18n";
import {
  badgeTiers, fetchCardHistory, fetchCardStats, fetchHealth,
  soldAgo, soldAt, type CardStats, type HistoryPage, type SaleRow,
} from "@/lib/history-api";
import cardIds from "@/data/card_ids.json";

/** 站点只收录了部分卡（当前 1419 张），不在索引里的卡不给跳转，避免 404 */
const KNOWN_IDS = new Set<number>(cardIds as number[]);

const TH = "whitespace-nowrap py-2 pr-3 text-left text-[10px] font-medium uppercase tracking-wider text-muted";

const platName = (p: string) => (p === "pc" ? "PC" : "主机");

function SaleTable({ rows, showPlayer, hidePlatform }: {
  rows: SaleRow[];
  showPlayer?: boolean;
  hidePlatform?: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-court-600">
      <table className="w-full text-sm">
        <thead className="bg-court-800">
          <tr>
            {showPlayer && <th className={TH}>球员</th>}
            <th className={TH}>成交时间</th>
            <th className={`${TH} text-right`}>成交价</th>
            <th className={`${TH} text-right`}>一口价</th>
            <th className={`${TH} text-right`}>竞标</th>
            <th className={`${TH} text-right`}>徽章</th>
            {!hidePlatform && <th className={`${TH} text-right`}>端</th>}
            <th className={`${TH} text-right`}>成交 ID</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const rar = rarity(r.overall ?? 0);
            return (
              <tr key={`${r.source_pool}-${r.sale_id}`}
                className="border-b border-court-600/50 text-[13px] even:bg-court-700/30 hover:bg-court-700/60">
                {showPlayer && (
                  <td className="w-full py-2 pr-3">
                    {KNOWN_IDS.has(r.card_id) ? (
                      <Link href={`/player/${r.card_id}/`} className="group inline-flex items-baseline gap-1.5 whitespace-nowrap">
                        <span className={`font-black ${rar.text}`}>{r.overall ?? "-"}</span>
                        <span className="text-slate-100 group-hover:text-accent">{r.player_name ?? r.card_id}</span>
                      </Link>
                    ) : (
                      <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap" title="这张卡暂无本站详情页">
                        <span className={`font-black ${rar.text}`}>{r.overall ?? "-"}</span>
                        <span className="text-slate-300">{r.player_name ?? r.card_id}</span>
                      </span>
                    )}
                    {(r.foil === 1 || r.is_original === 1) && (
                      <span className="ml-1.5 text-[10px] text-amber-300/80">
                        {r.foil === 1 ? "闪" : ""}{r.is_original === 1 ? "原主" : ""}
                      </span>
                    )}
                  </td>
                )}
                <td className="whitespace-nowrap py-2 pr-3 text-[11px] text-slate-300" title={soldAt(r.sold_at)}>
                  {soldAgo(r.sold_at)}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right font-medium text-gain">{fmtMt(r.sold_price)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right text-xs text-slate-300">
                  {r.buyout_value ? fmtMt(r.buyout_value) : "—"}
                </td>
                <td className="py-2 pr-3 text-right text-xs text-muted">{fmtNum(r.bid_count)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right text-[11px]">
                  {badgeTiers(r).length
                    ? badgeTiers(r).map((t) => (
                        <span key={t.key} className={`mr-1.5 inline-flex items-baseline gap-0.5 ${t.cls}`}>
                          <span className="font-bold">{t.count}</span>
                          <span className="text-[10px]">{t.label}</span>
                        </span>
                      ))
                    : <span className="text-muted">—</span>}
                </td>
                {!hidePlatform && (
                  <td className="whitespace-nowrap py-2 pr-3 text-right text-[11px] text-muted">{platName(r.platform)}</td>
                )}
                <td className="whitespace-nowrap py-2 text-right font-mono text-[10px] text-slate-500" title={`${r.source_pool} / ${r.sale_id}`}>
                  {r.sale_id.length > 12 ? `${r.sale_id.slice(0, 6)}…${r.sale_id.slice(-4)}` : r.sale_id}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 详情页：这张卡的成交历史 + 单卡统计（端 / 时间窗独立切换，徽章溢价只做同卡对照） */
const WINDOWS: { key: "24h" | "7d"; label: string; hours: number }[] = [
  { key: "24h", label: "近 24 小时", hours: 24 },
  { key: "7d", label: "近 7 天", hours: 24 * 7 },
];

const PLAT_TABS: { key: "consoles" | "pc"; label: string }[] = [
  { key: "consoles", label: "主机端" },
  { key: "pc", label: "PC 端" },
];

export function AuctionHistoryPanel({ cardId }: { cardId: number | string }) {
  const [plat, setPlat] = useState<"consoles" | "pc">("consoles");
  const [win, setWin] = useState<"24h" | "7d">("24h");
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [stats, setStats] = useState<CardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncAt, setSyncAt] = useState<number | null>(null);
  const [reload, setReload] = useState(0);

  const winHours = WINDOWS.find((w) => w.key === win)!.hours;

  useEffect(() => {
    let alive = true;
    const from = Math.floor(Date.now() / 1000) - winHours * 3600;
    setLoading(true);
    setError(null);
    setRows([]);
    setPage(null);
    Promise.all([
      fetchCardHistory(cardId, { platform: plat, date_from: from, page_size: 20, sort: "time_desc" }),
      fetchCardStats(cardId, { platform: plat, date_from: from }),
      fetchHealth(),
    ])
      .then(([h, s, health]) => {
        if (!alive) return;
        if (health.ok) setSyncAt(health.data.last_sync ?? null);
        setStats(s.ok ? s.data : null);
        if (h.ok) {
          setRows(h.data.items);
          setPage(h.data);
          setError(null);
        } else {
          setRows([]);
          setPage(null);
          setError(h.error);   // 失败只走错误态，绝不落到"暂无成交"
        }
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "网络错误");
      })
      .finally(() => {
        if (alive) setLoading(false);   // 无论成功失败都收尾，避免永远"加载中"
      });
    return () => { alive = false; };
  }, [cardId, plat, win, winHours, reload]);

  const loadMore = useCallback(async () => {
    if (!page?.has_more || more || loading) return;
    setMore(true);
    const from = Math.floor(Date.now() / 1000) - winHours * 3600;
    try {
      const r = await fetchCardHistory(cardId, {
        platform: plat, date_from: from, page_size: 20, cursor: page.next_cursor, sort: "time_desc",
      });
      if (r.ok) {
        setRows((p) => [...p, ...r.data.items]);
        setPage(r.data);
        setError(null);
      } else {
        setError(r.error);
      }
    } finally {
      setMore(false);
    }
  }, [cardId, page, plat, winHours, more, loading]);

  const hof = stats?.hof_compare;
  const hofDelta =
    hof?.with_hof?.avg_price != null && hof?.without_hof?.avg_price
      ? Math.round(((hof.with_hof.avg_price - hof.without_hof.avg_price) / hof.without_hof.avg_price) * 100)
      : null;
  const winLabel = WINDOWS.find((w) => w.key === win)!.label;
  const platLabel = plat === "pc" ? "PC 端" : "主机端";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted">端</span>
        {PLAT_TABS.map((t) => (
          <button key={t.key} onClick={() => setPlat(t.key)}
            className={`rounded-md border px-2.5 py-0.5 font-bold transition ${
              plat === t.key
                ? t.key === "pc"
                  ? "border-sky-400 bg-sky-400/15 text-sky-300"
                  : "border-gain bg-gain/15 text-gain"
                : "border-court-600 text-slate-400 hover:text-ink"
            }`}>
            {t.label}
          </button>
        ))}
        <span className="ml-3 text-muted">时间</span>
        {WINDOWS.map((w) => (
          <button key={w.key} onClick={() => setWin(w.key)}
            className={`rounded-md border px-2 py-0.5 ${win === w.key ? "border-accent bg-accent/15 text-accent" : "border-court-600 text-slate-400"}`}>
            {w.label}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-slate-500">
          {loading ? "加载中…" : `${winLabel} · ${platLabel}`}
          {syncAt ? <span className="text-slate-600"> · 成交库同步至 {soldAt(syncAt)}</span> : null}
        </span>
      </div>

      {stats && stats.total.sales > 0 ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: `${winLabel}成交`, value: fmtNum(stats.total.sales) },
            { label: "最近成交", value: soldAgo(stats.total.last_sold_at) },
            {
              label: "均价",
              value: stats.by_platform.length
                ? fmtMt(Math.round(
                    stats.by_platform.reduce((s, p) => s + (p.avg_price ?? 0) * p.sales, 0) /
                    Math.max(1, stats.by_platform.reduce((s, p) => s + p.sales, 0)),
                  ))
                : "—",
            },
            { label: "带徽章成交", value: fmtNum(stats.by_platform.reduce((s, p) => s + (p.with_badges ?? 0), 0)) },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-court-600 bg-court-800 px-3 py-2">
              <div className="text-[11px] text-muted">{s.label}</div>
              <div className="mt-0.5 truncate font-mono text-sm text-ink">{s.value}</div>
            </div>
          ))}
        </div>
      ) : null}

      {stats && stats.by_platform.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
          {stats.by_platform.map((p) => (
            <span key={p.platform}>
              {platName(p.platform)} {fmtNum(p.sales)} 笔 · 均价 <b className="text-ink/90">{p.avg_price != null ? fmtMt(p.avg_price) : "—"}</b>
              {p.max_price != null && <> · 最高 {fmtMt(p.max_price)}</>}
            </span>
          ))}
          {hof && hof.with_hof?.sales ? (
            <span className="text-slate-400">
              HOF 对照：有 {fmtNum(hof.with_hof.sales)} 笔均价 {fmtMt(hof.with_hof.avg_price)}
              {hof.without_hof?.sales ? (
                <>
                  ，无 {fmtNum(hof.without_hof.sales)} 笔均价 {fmtMt(hof.without_hof.avg_price)}
                  {hofDelta != null && (
                    <b className={hofDelta >= 0 ? "text-gain" : "text-rose-400"}> · {hofDelta >= 0 ? "+" : ""}{hofDelta}%</b>
                  )}
                  <span className="text-slate-500">（同卡对照，跨卡不可直接比较）</span>
                </>
              ) : (
                <span className="text-slate-500">；本区间暂无未带 HOF 的同卡成交，比例先不算</span>
              )}
            </span>
          ) : null}
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-slate-500">
        徽章按档位显示：<span className="text-violet-300">名人堂</span> / <span className="text-amber-300">传奇</span> / <span className="text-yellow-300">黄金</span>。
        2KDB 只回徽章数字 id，能确定档位，不能确定具体是哪一枚徽章。
      </p>

      {/* 三态：加载中 → 不做任何空态判断；失败 → 错误 + 重试；成功 0 条 → 暂无成交 */}
      {loading ? (
        <div className="rounded-xl border border-court-600 bg-court-800/60 px-3 py-8 text-center text-[12px] text-slate-400">
          正在读取成交记录…
        </div>
      ) : error ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-4 text-center">
          <p className="text-[12px] text-amber-200/90">成交记录读取失败（{error}）</p>
          <button onClick={() => setReload((n) => n + 1)}
            className="mt-2 rounded-md border border-amber-400/40 px-3 py-1 text-[11px] font-bold text-amber-200 transition hover:bg-amber-400/15">
            重试
          </button>
        </div>
      ) : rows.length ? (
        <>
          <SaleTable rows={rows} hidePlatform />
          {page?.has_more && (
            <button onClick={loadMore} disabled={more}
              className="w-full rounded-lg border border-court-600 py-1.5 text-[11px] text-slate-400 transition hover:border-accent/50 hover:text-accent disabled:opacity-50">
              {more ? "加载中…" : "加载更多成交"}
            </button>
          )}
        </>
      ) : (
        <div className="rounded-xl border border-court-600 bg-court-800/60 px-3 py-6 text-center text-[12px] text-slate-500">
          这个时间窗内暂无成交记录{win === "24h" ? "，可以切到「近 7 天」看看。" : "。"}
        </div>
      )}
    </div>
  );
}