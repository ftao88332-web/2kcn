"use client";

/** 真实在售挂单（Auction House）
 *
 * 数据来自 listings.json，条目 100% 取自 2KDB 拍卖接口：
 * 不存在“用均价/成交记录补位”的逻辑，也从不推断缺失字段。
 *
 * 2KDB 只公开“临近结束”的挂单（实测单条可见 2–12 分钟），因此这里展示的是
 * 在售挂单的实时切片，不是市场全量 —— 文案必须与此一致，不夸大覆盖范围。
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Listing, ListingsDoc, fmtMt, fmtNum, relativeBy } from "@/lib/core";
import { useListings } from "@/lib/use-prices";
import { rarity } from "@/lib/i18n";
import BadgeCount from "@/components/badge-count";

const POLL_HINT = "采集端每 20 秒拉取一次；2KDB 只返回临近结束的挂单（实测单条可见 2–12 分钟）。";

const platName = (p?: string) => (p === "pc" ? "PC" : "主机");

/** 每秒一跳，仅在挂载后启用（避免服务端渲染时读到本地时钟） */
function useTick(): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** 用采集端返回的 serverNow 校准本机时钟偏移，倒计时不会因页面停留/缓存跑偏 */
function useSkew(serverNow: string | null | undefined): number {
  const [skew, setSkew] = useState(0);
  useEffect(() => {
    const t = serverNow ? Date.parse(serverNow) : NaN;
    if (!Number.isFinite(t)) return;
    const raw = t - Date.now();
    // 只用来修本机时钟漂移（秒到分钟级）；数据本身旧了就照旧报过期，不能把倒计时倒回过去
    setSkew(Math.max(-120_000, Math.min(120_000, raw)));
  }, [serverNow]);
  return skew;
}

function leftSeconds(iso: string, now: number): number | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((t - now) / 1000));
}

/** 剩余时间：两小时内用 时:分:秒，以内用 分:秒 */
function fmtLeft(sec: number | null): string {
  if (sec == null) return "—";
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

type Phase = "loading" | "ok" | "partial" | "failed" | "stale";

function phaseOf(doc: ListingsDoc | null, loading: boolean, now: number): Phase {
  if (!doc || !doc.ts) return "loading";
  if (doc.scan?.status === "failed") return "failed";
  const ts = Date.parse(doc.ts);
  // 采集端 1 分钟一版；超过 6 分钟没更新，判定为数据可能过期
  if (Number.isFinite(ts) && now && now - ts > 6 * 60_000) return "stale";
  if (doc.scan?.status === "partial") return "partial";
  if (loading) return "loading";
  return "ok";
}

function StatusNote({ phase, doc }: { phase: Phase; doc: ListingsDoc | null }) {
  const lastOk = doc?.scan?.lastOkAt ? relativeBy(doc.scan.lastOkAt) : null;
  if (phase === "failed") {
    return (
      <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200/90">
        本轮采集失败，下面是上一次成功采集的挂单，可能已有变化{lastOk ? `（最后成功：${lastOk}）` : ""}。
      </p>
    );
  }
  if (phase === "partial") {
    return (
      <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200/90">
        本次只成功采集了部分价格池，列表可能不完整{lastOk ? `（最后完整扫描：${lastOk}）` : ""}。
      </p>
    );
  }
  if (phase === "stale") {
    return (
      <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200/90">
        数据已超过 6 分钟未更新，可能过期{lastOk ? `（最后完整扫描：${lastOk}）` : ""}。
      </p>
    );
  }
  return null;
}

function EmptyState({ phase, doc }: { phase: Phase; doc: ListingsDoc | null }) {
  if (phase === "loading") {
    return (
      <div>
        <p className="text-lg font-bold text-ink">正在获取拍卖数据</p>
        <p className="mt-1 text-xs text-muted">首次采集尚未完成，稍后刷新即可。</p>
      </div>
    );
  }
  if (phase === "failed") {
    const lastOk = doc?.scan?.lastOkAt ? relativeBy(doc.scan.lastOkAt) : null;
    return (
      <div>
        <p className="text-lg font-bold text-amber-200">拍卖数据暂时不可用</p>
        <p className="mt-1 text-xs text-muted">
          采集端暂时取不到挂单{lastOk ? `，最后成功采集于 ${lastOk}` : ""}。这里不会用成交记录或均价代替。
        </p>
      </div>
    );
  }
  if (phase === "stale") {
    const last = doc?.ts ? relativeBy(doc.ts) : null;
    return (
      <div>
        <p className="text-lg font-bold text-amber-200">挂单数据已过期</p>
        <p className="mt-1 text-xs text-muted">
          最近一次采集在{last ? ` ${last}` : "较早时候"}，超过 6 分钟没有更新，这里不再显示可能已经结束的挂单。采集端恢复后会自动更新。
        </p>
      </div>
    );
  }
  return (
    <div>
      <p className="text-lg font-bold text-ink">暂无可展示的在售挂单</p>
      <p className="mt-1 text-xs text-muted">{POLL_HINT}</p>
    </div>
  );
}

function Row({ x, now, showPlayer }: { x: Listing; now: number; showPlayer?: boolean }) {
  const left = leftSeconds(x.e, now);
  const rar = rarity(x.ov ?? 0);
  return (
    <tr className="border-b border-court-600/50 text-[13px] even:bg-court-700/30 hover:bg-court-700/60">
      {showPlayer && (
        <td className="w-full py-2 pr-3">
          <Link href={`/player/${x.c}/`} className="group inline-flex items-baseline gap-1.5 whitespace-nowrap">
            <span className={`font-black ${rar.text}`}>{x.ov ?? "-"}</span>
            <span className="text-slate-100 group-hover:text-accent">{x.n ?? x.c}</span>
          </Link>
        </td>
      )}
      <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs text-slate-300">{fmtLeft(left)}</td>
      <td className="whitespace-nowrap py-2 pr-3 text-right font-medium text-gain">
        {x.b != null ? fmtMt(x.b) : "—"}
      </td>
      <td className="py-2 pr-3 text-right text-xs text-muted">{x.nb != null ? fmtNum(x.nb) : "—"}</td>
      <td className="whitespace-nowrap py-2 pr-3 text-right text-xs text-slate-300">{x.o ? fmtMt(x.o) : "—"}</td>
      <td className="whitespace-nowrap py-2 pr-3 text-right"><BadgeCount n={x.bd} /></td>
      <td className="whitespace-nowrap py-2 pr-3 text-right text-[11px] text-muted">{platName(x.p)}</td>
      <td className="whitespace-nowrap py-2 text-right font-mono text-[10px] text-slate-500" title={x.id}>
        {x.id.length > 12 ? `${x.id.slice(0, 6)}…${x.id.slice(-4)}` : x.id}
      </td>
    </tr>
  );
}

const TH = "whitespace-nowrap py-2 pr-3 text-left text-[10px] font-medium uppercase tracking-wider text-muted";

/** 详情页：这张卡的全部在售挂单 */
export function AuctionHousePanel({ cardId }: { cardId: number | string }) {
  const { doc, loading } = useListings();
  const now = useTick();
  const skew = useSkew(doc?.serverNow);
  const phase = phaseOf(doc, loading, now + skew);

  const rows = useMemo(() => {
    const all = doc?.items ?? [];
    return all
      .filter((x) => String(x.c) === String(cardId))
      .slice()
      .sort((a, b) => (a.e || "").localeCompare(b.e || ""));
  }, [doc, cardId]);

  const live = rows.filter((x) => {
    const l = leftSeconds(x.e, now + skew);
    return l != null && l > 0;
  });

  const minBuyout = live.reduce<number | null>(
    (m, x) => (x.o && (m == null || x.o < m) ? x.o : m), null);
  const newest = live.reduce<string | null>(
    (m, x) => (m == null || (x.f || "") > m ? x.f : m), null);

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[11px] text-muted">
        <span>在售 <b className="text-ink/90">{live.length}</b> 条</span>
        <span>·</span>
        <span>最低一口价 <b className="text-ink/90">{minBuyout ? fmtMt(minBuyout) : "—"}</b></span>
        <span>·</span>
        <span>最新发现 {newest ? relativeBy(newest) : "—"}</span>
        <span className="ml-auto text-slate-500">
          {doc?.ts ? `采集于 ${relativeBy(doc.ts)}` : "尚未采集"}
        </span>
      </div>

      <div className="space-y-2">
        <StatusNote phase={phase} doc={doc} />

        {live.length === 0 ? (
          <div className="rounded-lg border border-court-600 bg-court-900/50 px-3 py-4">
            <EmptyState phase={phase} doc={doc} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-court-600">
                  <th className={TH}>剩余</th>
                  <th className={`${TH} text-right`}>当前出价</th>
                  <th className={`${TH} text-right`}>竞标</th>
                  <th className={`${TH} text-right`}>一口价</th>
                  <th className={`${TH} text-right`}>徽章</th>
                  <th className={`${TH} text-right`}>端</th>
                  <th className={`${TH} text-right`}>挂单 ID</th>
                </tr>
              </thead>
              <tbody>
                {live.map((x) => <Row key={x.id} x={x} now={now + skew} />)}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {live.length > 0 && (
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">{POLL_HINT}</p>
      )}
    </div>
  );
}

/** 全站市场页：在售挂单的总览 + 两个精选 + 完整列表 */
export function AuctionBoard({ limit = 40 }: { limit?: number }) {
  const { doc, loading } = useListings();
  const now = useTick();
  const skew = useSkew(doc?.serverNow);
  const phase = phaseOf(doc, loading, now + skew);

  const live = useMemo(() => {
    return (doc?.items ?? [])
      .filter((x) => {
        const l = leftSeconds(x.e, now + skew);
        return l != null && l > 0;
      })
      .sort((a, b) => (a.e || "").localeCompare(b.e || ""));
  }, [doc, now, skew]);

  const newest = useMemo(
    () => live.slice().sort((a, b) =>
      (b.f || "").localeCompare(a.f || "") || (b.e || "").localeCompare(a.e || "")
    ).slice(0, 6),
    [live]);
  const earliest = useMemo(
    () => live.slice().sort((a, b) =>
      (a.f || "").localeCompare(b.f || "") || (a.e || "").localeCompare(b.e || "")
    ).slice(0, 6),
    [live]);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className="text-base font-bold text-ink">拍卖行 · 在售挂单</h2>
        <span className="text-[10px] uppercase tracking-widest text-slate-500">Auction House</span>
        <span className="ml-auto text-[11px] text-muted">
          在售 <b className="text-ink/90">{live.length}</b> 条 ·{" "}
          {doc?.ts ? `采集于 ${relativeBy(doc.ts)}` : "尚未采集"}
        </span>
      </div>

      <StatusNote phase={phase} doc={doc} />

      <p className="rounded-lg border border-court-600 bg-court-800/60 px-3 py-2 text-[11px] leading-relaxed text-muted">
        条目全部来自 2KDB 拍卖接口的实时挂单，不做价格推算，也不拿成交记录补位。
        {POLL_HINT}
      </p>

      {live.length === 0 ? (
        <div className="rounded-lg border border-court-600 bg-court-900/50 px-3 py-4">
          <EmptyState phase={phase} doc={doc} />
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {[
              { title: "最新发现", hint: "本站刚采到、当前仍在售", rows: newest },
              { title: "最早仍在售", hint: "本站首次采到最早、且目前未结束", rows: earliest },
            ].map((g) => (
              <div key={g.title} className="rounded-xl border border-court-600 bg-court-800 p-3">
                <div className="mb-1.5 flex items-baseline gap-2">
                  <p className="text-xs font-bold text-ink">{g.title}</p>
                  <span className="text-[10px] text-slate-500">{g.hint}</span>
                </div>
                <ul className="space-y-1">
                  {g.rows.map((x) => (
                    <li key={x.id} className="flex items-baseline gap-2 text-[12px]">
                      <span className="w-12 shrink-0 font-mono text-[11px] text-slate-300">
                        {fmtLeft(leftSeconds(x.e, now + skew))}
                      </span>
                      <Link href={`/player/${x.c}/`} className="group truncate">
                        <span className={`mr-1.5 font-black ${rarity(x.ov ?? 0).text}`}>{x.ov ?? "-"}</span>
                        <span className="text-slate-200 group-hover:text-accent">{x.n ?? x.c}</span>
                      </Link>
                      <span className="ml-auto shrink-0 font-mono text-gain">{fmtMt(x.b)}</span>
                    </li>
                  ))}
                  {g.rows.length === 0 && (
                    <li className="text-[11px] text-slate-500">当前没有符合条件的挂单。</li>
                  )}
                </ul>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-court-600">
            <table className="w-full text-sm">
              <thead className="bg-court-800">
                <tr>
                  <th className={TH}>球员</th>
                  <th className={TH}>剩余</th>
                  <th className={`${TH} text-right`}>当前出价</th>
                  <th className={`${TH} text-right`}>竞标</th>
                  <th className={`${TH} text-right`}>一口价</th>
                  <th className={`${TH} text-right`}>徽章</th>
                  <th className={`${TH} text-right`}>端</th>
                  <th className={`${TH} text-right`}>挂单 ID</th>
                </tr>
              </thead>
              <tbody>
                {live.slice(0, limit).map((x) => (
                  <Row key={x.id} x={x} now={now + skew} showPlayer />
                ))}
              </tbody>
            </table>
          </div>
          {live.length > limit && (
            <p className="text-[11px] text-slate-500">
              仅显示剩余时间最近的 {limit} 条，共 {live.length} 条在售。
            </p>
          )}
        </>
      )}
    </section>
  );
}
