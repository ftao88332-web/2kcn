"use client";

import { useEffect, useState } from "react";
import { HistDoc, ListingsDoc, LiveDoc, PricesDoc, withBase } from "@/lib/core";

/** 实时刷新间隔（采集端每分钟一轮） */
const FAST_TTL = 60_000;
/** 全量快照 5 分钟一更，别让 577KB 的 prices.json 每分钟被下拉 */
const SLOW_TTL = 5 * 60_000;

const cache = new Map<string, { at: number; doc: unknown; ttl: number }>();

function stamp(): number {
  return Math.floor(Date.now() / 60_000);
}

/** 拉一份 /data/<name>.json：进程内共享缓存，页面停留时按 ttl 自动更新 */
function useJson<T>(name: string, ttl = FAST_TTL): { doc: T | null; loading: boolean } {
  const [doc, setDoc] = useState<T | null>(() => {
    const hit = cache.get(name);
    return hit ? (hit.doc as T) : null;
  });
  const [loading, setLoading] = useState(() => !cache.get(name));

  useEffect(() => {
    let alive = true;
    const tick = () => {
      const hit = cache.get(name);
      if (hit && Date.now() - hit.at < hit.ttl) {
        if (alive) { setDoc(hit.doc as T); setLoading(false); }
        return;
      }
      fetch(withBase(`/data/${name}.json?t=${stamp()}`))
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((d: T) => {
          cache.set(name, { at: Date.now(), doc: d, ttl });
          if (alive) setDoc(d);
        })
        .catch(() => undefined)
        .finally(() => { if (alive) setLoading(false); });
    };
    tick();
    const id = setInterval(tick, ttl);
    return () => { alive = false; clearInterval(id); };
  }, [name, ttl]);

  return { doc, loading };
}

/** 全量快照：全库价格 / 成交记录（5 分钟一更） */
export function usePrices(): { doc: PricesDoc | null; loading: boolean } {
  return useJson<PricesDoc>("prices", SLOW_TTL);
}

/** 实时池：活跃卡最新价 + 最近成交（1 分钟一更） */
export function useLive(): { doc: LiveDoc | null; loading: boolean } {
  return useJson<LiveDoc>("live");
}

/** 自建历史点位：24h / 7d 真实区间（1 分钟一更，桶内覆盖） */
export function useHist(): { doc: HistDoc | null; loading: boolean } {
  return useJson<HistDoc>("hist");
}

/** 真实在售挂单：采集端每 20 秒一轮，发布 1 分钟一次 */
export function useListings(): { doc: ListingsDoc | null; loading: boolean } {
  return useJson<ListingsDoc>("listings");
}
