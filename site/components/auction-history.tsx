"use client";

/** 拍卖成交历史（Cloudflare Worker + D1）
 *
 * 与「在售挂单」严格区分：
 *   挂单 = listings.json，只覆盖临近结束的实时切片；
 *   成交历史 = D1 里逐笔追加的真实成交，只追加不删除，幂等去重。
 * 徽章只展示等级计数（HOF / LGD / GLD），不伪造徽章名。
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { fmtMt, fmtNum } from "@/lib/core";
import { rarity } from "@/lib/i18n";
import {
  badgeLabel, fetchCardHistory, fetchCardStats, fetchHistory, fetchSummary,
  soldAgo, soldAt, type CardStats, type HistoryPage, type SaleRow, type Summary,
} from "@/lib/history-api";
import cardIds from "@/data/card_ids.json";

/** 站点只收录了部分卡（当前 1419 张），不在索引里的卡不给跳转，避免 404 */
const KNOWN_IDS = new Set<number>(cardIds as number[]);

const TH = "whitespace-nowrap py-2 pr-3 text-left text-[10px] font-medium uppercase tracking-wider text-muted";

const platName = (p: string) => (p === "pc" ? "PC" : "主机");

function Btn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-2.5 py-1.5 transition ${active ? "bg-accent/20 text-accent" : "text-slate-400 hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

function SaleTable({ rows, showPlayer, showPool }: {
  rows: SaleRow[];
  showPlayer?: boolean;
  showPool?: boolean;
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
            <th className={`${TH} text-right`}>端</th>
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
                <td className="whitespace-nowrap py-2 pr-3 text-right text-[11px] text-muted">{badgeLabel(r)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right text-[11px] text-muted">{platName(r.platform)}</td>
                <td className="whitespace-nowrap py-2 text-right font-mono text-[10px] text-slate-500" title={`${r.source_pool} / ${r.sale_id}`}>
                  {r.sale_id.length > 12 ? `${r.sale_id.slice(0, 6)}…${r.sale_id.slice(-4)}` : r.sale_id}
                </td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr><td colSpan={showPlayer ? 8 : 7} className="px-3 py-6 text-center text-[12px] text-slate-500">没有符合条件的成交记录。</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

type Win = "24h" | "7d" | "all";
type Sort = "time_desc" | "price_desc";

const PRICE_STEPS: { label: string; v: number | null }[] = [
  { label: "不限", v: null },
  { label: "≥ 1 万", v: 10000 },
  { label: "≥ 5 万", v: 50000 },
  { label: "≥ 20 万", v: 200000 },
];

/** 行情页：全站成交历史（全局翻页 + 过滤 + 排序） */
export function AuctionHistoryBoard({ initialLimit = 30 }: { initialLimit?: number }) {
  const [platform, setPlatform] = useState<"" | "pc" | "consoles">("");
  const [win, setWin] = useState<Win>("24h");
  const [level, setLevel] = useState<"" | "hof" | "legend">("");
  const [minPrice, setMinPrice] = useState<number | null>(null);
  const [sort, setSort] = useState<Sort>("time_desc");

  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 过滤条件一变就重新从头拉，不能把旧游标带过来
  const key = `${platform}|${win}|${level}|${minPrice ?? ""}|${sort}`;

  useEffect(() => {
    let alive = true;
    fetchSummary(platform || undefined).then((r) => { if (alive && r.ok) setSummary(r.data); });
    return () => { alive = false; };
  }, [platform]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const now = Math.floor(Date.now() / 1000);
    const dateFrom = win === "24h" ? now - 86400 : win === "7d" ? now - 7 * 86400 : null;
    fetchHistory({
      platform: platform || undefined,
      badge_level: level || undefined,
      min_price: minPrice,
      date_from: dateFrom,
      sort,
      page_size: initialLimit,
    }).then((r) => {
      if (!alive) return;
      if (!r.ok) { setError(r.error); setRows([]); setPage(null); }
      else { setRows(r.data.items); setPage(r.data); }
      setLoading(false);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, initialLimit]);

  async function loadMore() {
    if (!page?.has_more || loading) return;
    setLoading(true);
    const now = Math.floor(Date.now() / 1000);
    const dateFrom = win === "24h" ? now - 86400 : win === "7d" ? now - 7 * 86400 : null;
    const r = await fetchHistory({
      platform: platform || undefined,
      badge_level: level || undefined,
      min_price: minPrice,
      date_from: dateFrom,
      sort,
      cursor: page.next_cursor,
      offset: page.next_offset ?? undefined,
      page_size: initialLimit,
    });
    if (!r.ok) setError(r.error);
    else { setRows((prev) => [...prev, ...r.data.items]); setPage(r.data); }
    setLoading(false);
  }

  const totals = summary?.total;
  const day = summary?.last_24h;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className="text-base font-bold text-ink">拍卖成交历史</h2>
        <span className="text-[10px] uppercase tracking-widest text-slate-500">Auction History</span>
        <span className="ml-auto text-[11px] text-muted">
          {totals ? `库内 ${fmtNum(totals.sales)} 笔 · 覆盖 ${fmtNum(totals.cards)} 张卡` : "读取中…"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "累计成交", value: totals ? fmtNum(totals.sales) : "—" },
          { label: "近 24 小时", value: day ? fmtNum(day.sales) : "—" },
          { label: "近 24h 均价", value: day?.avg_price != null ? fmtMt(day.avg_price) : "—" },
          { label: "最近一笔", value: totals?.last_sold_at ? soldAgo(totals.last_sold_at) : "—" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-court-600 bg-court-800 px-3 py-2.5">
            <div className="text-[11px] text-muted">{s.label}</div>
            <div className="mt-0.5 truncate font-mono text-sm text-ink">{s.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex overflow-hidden rounded-lg border border-court-600">
          {([["", "全部端"], ["pc", "PC"], ["consoles", "主机"]] as ["" | "pc" | "consoles", string][]).map(([v, l]) => (
            <Btn key={l} active={platform === v} onClick={() => setPlatform(v)}>{l}</Btn>
          ))}
        </div>
        <div className="flex overflow-hidden rounded-lg border border-court-600">
          {([["24h", "24 小时"], ["7d", "7 天"], ["all", "全部"]] as [Win, string][]).map(([v, l]) => (
            <Btn key={v} active={win === v} onClick={() => setWin(v)}>{l}</Btn>
          ))}
        </div>
        <div className="flex overflow-hidden rounded-lg border border-court-600">
          {([["", "不限徽章"], ["hof", "有 HOF"], ["legend", "有 LGD"]] as ["" | "hof" | "legend", string][]).map(([v, l]) => (
            <Btn key={l} active={level === v} onClick={() => setLevel(v)}>{l}</Btn>
          ))}
        </div>
        <div className="flex overflow-hidden rounded-lg border border-court-600">
          {PRICE_STEPS.map((s) => (
            <Btn key={s.label} active={minPrice === s.v} onClick={() => setMinPrice(s.v)}>{s.label}</Btn>
          ))}
        </div>
        <div className="ml-auto flex overflow-hidden rounded-lg border border-court-600">
          {([["time_desc", "最新"], ["price_desc", "最贵"]] as [Sort, string][]).map(([v, l]) => (
            <Btn key={v} active={sort === v} onClick={() => setSort(v)}>{l}</Btn>
          ))}
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-[11px] text-amber-200/90">
          成交历史接口暂时不可用（{error}）。这不影响上方在售挂单，也不会用均价顶替。
        </div>
      ) : (
        <>
          <SaleTable rows={rows} showPlayer />
          <div className="flex items-center gap-3">
            <span className="text-[11px] text-slate-500">
              {loading ? "读取中…" : `已显示 ${rows.length} 笔`}
            </span>
            {page?.has_more && (
              <button onClick={loadMore} disabled={loading}
                className="ml-auto rounded-lg border border-court-600 px-3 py-1.5 text-[11px] text-slate-400 transition hover:border-accent/50 hover:text-accent disabled:opacity-50">
                {loading ? "加载中…" : "加载更多"}
              </button>
            )}
          </div>
        </>
      )}

      <p className="text-[10px] leading-relaxed text-slate-500">
        逐笔来自 2KDB 拍卖成交接口，按「采集池 + 成交 ID」幂等去重后写入 Cloudflare D1；只追加，不删除，不做补值。
      </p>
    </section>
  );
}

/** 详情页：这张卡的成交历史 + 单卡统计（徽章溢价只做同卡对照） */
export function AuctionHistoryPanel({ cardId }: { cardId: number | string }) {
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [stats, setStats] = useState<CardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      fetchCardHistory(cardId, { page_size: 20, sort: "time_desc" }),
      fetchCardStats(cardId),
    ]).then(([h, s]) => {
      if (!alive) return;
      if (h.ok) { setRows(h.data.items); setPage(h.data); } else { setError(h.error); setRows([]); }
      if (s.ok) setStats(s.data);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [cardId]);

  async function loadMore() {
    if (!page?.has_more || loading) return;
    setLoading(true);
    const r = await fetchCardHistory(cardId, { page_size: 20, cursor: page.next_cursor, sort: "time_desc" });
    if (!r.ok) setError(r.error);
    else { setRows((p) => [...p, ...r.data.items]); setPage(r.data); }
    setLoading(false);
  }

  const hof = stats?.hof_compare;
  const hofDelta =
    hof?.with_hof?.avg_price != null && hof?.without_hof?.avg_price
      ? Math.round(((hof.with_hof.avg_price - hof.without_hof.avg_price) / hof.without_hof.avg_price) * 100)
      : null;

  return (
    <div className="space-y-3">
      {stats && stats.total.sales > 0 ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: "成交笔数", value: fmtNum(stats.total.sales) },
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
                <span className="text-slate-500">；暂无未带 HOF 的同卡成交，比例先不算</span>
              )}
            </span>
          ) : null}
        </div>
      )}

      {error ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-[11px] text-amber-200/90">
          成交历史暂时不可用（{error}）。
        </div>
      ) : (
        <>
          <SaleTable rows={rows} />
          {page?.has_more && (
            <button onClick={loadMore} disabled={loading}
              className="w-full rounded-lg border border-court-600 py-1.5 text-[11px] text-slate-400 transition hover:border-accent/50 hover:text-accent disabled:opacity-50">
              {loading ? "加载中…" : "加载更多成交"}
            </button>
          )}
          {!loading && !rows.length && (
            <p className="text-[11px] text-slate-500">这张卡还没有被采集到成交记录，补录会持续往回翻。</p>
          )}
        </>
      )}
    </div>
  );
}
