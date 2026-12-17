"use client";

import { useEffect, useState } from "react";

export type CardMarks = {
  rank: Set<number>;
  lineup: Set<number>;
  compare: Set<number>;
};

const EMPTY: CardMarks = { rank: new Set(), lineup: new Set(), compare: new Set() };

/** 读取一张卡是否已经进入「我的排名 / 阵容 / 比较」。
 *  三个功能都只存 localStorage，这里统一读取，卡片上展示一致的状态角标。
 *  必须在挂载后读取，避免静态导出的 hydration 差异。 */
export function useCardMarks(): CardMarks {
  const [marks, setMarks] = useState<CardMarks>(EMPTY);

  useEffect(() => {
    const read = (): CardMarks => {
      const rank = new Set<number>();
      const lineup = new Set<number>();
      const compare = new Set<number>();
      try {
        const doc = JSON.parse(localStorage.getItem("rankings_v1") || "null");
        for (const s of doc?.schemes ?? []) {
          for (const p of Object.keys(s.positions ?? {})) {
            for (const it of s.positions[p] ?? []) {
              const id = Number(it?.card_id);
              if (id) rank.add(id);
            }
          }
        }
      } catch { /* 本地数据损坏时忽略，不影响卡片展示 */ }
      try {
        const arr = JSON.parse(localStorage.getItem("lineup_v1") || "[]");
        if (Array.isArray(arr)) for (const v of arr) if (v) lineup.add(Number(v));
      } catch { /* ignore */ }
      try {
        const arr = JSON.parse(localStorage.getItem("compare_v1") || "[]");
        if (Array.isArray(arr)) for (const v of arr) if (v) compare.add(Number(v));
      } catch { /* ignore */ }
      return { rank, lineup, compare };
    };
    setMarks(read());
    const onChange = () => setMarks(read());
    window.addEventListener("storage", onChange);
    window.addEventListener("sk-marks", onChange);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener("sk-marks", onChange);
    };
  }, []);

  return marks;
}

/** 排名 / 阵容 / 比较页面在写入本地数据后调用，让同一页里的卡片角标立即刷新。 */
export function notifyCardMarks() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("sk-marks"));
}
