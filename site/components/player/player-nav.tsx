"use client";

import { useEffect, useRef, useState } from "react";

export interface NavItem {
  id: string;
  label: string;
  en?: string;
  /** 无数据时隐藏 */
  disabled?: boolean;
}

/** 详情页吸顶锚点导航：点击滚动定位、滚动时高亮当前模块、支持 URL hash。 */
export default function PlayerNav({ items }: { items: NavItem[] }) {
  const shown = items.filter((i) => !i.disabled);
  const [active, setActive] = useState(shown[0]?.id ?? "");
  const ids = shown.map((i) => i.id).join("|");
  // 点击跳转后短暂锁定高亮，避免平滑滚动过程中被滚动监听改回上一个模块
  const lock = useRef<string | null>(null);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const list = ids.split("|").filter(Boolean);
    const onScroll = () => {
      if (lock.current) return;
      // 以导航下沿为准，取最后一个已经越过它的模块
      const line = 130;
      let cur = list[0];
      for (const id of list) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) cur = id;
      }
      // 滚到底部时高亮最后一块
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) {
        cur = list[list.length - 1];
      }
      setActive((prev) => (prev === cur ? prev : cur));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [ids]);

  useEffect(() => {
    return () => {
      if (lockTimer.current) clearTimeout(lockTimer.current);
    };
  }, []);

  // 打开就带 hash（比如从收藏/分享进来）时，定位过去
  useEffect(() => {
    const hash = window.location.hash.replace("#", "");
    if (!hash) return;
    const el = document.getElementById(hash);
    if (el) {
      el.scrollIntoView({ block: "start" });
      setActive(hash);
    }
  }, []);

  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    lock.current = id;
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => {
      lock.current = null;
    }, 1200);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    window.history.replaceState(null, "", `#${id}`);
    setActive(id);
  };

  return (
    <nav
      aria-label="页面模块导航"
      className="sticky top-16 z-30 -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-court-600 bg-court-800/95 p-1.5 shadow-lg shadow-black/20 backdrop-blur"
    >
      {shown.map((t) => (
        <button
          key={t.id}
          onClick={() => jump(t.id)}
          className={`shrink-0 rounded-lg px-3 py-1.5 text-xs transition ${
            active === t.id
              ? "bg-accent/20 text-accent"
              : "text-slate-400 hover:bg-court-700/60 hover:text-ink"
          }`}
        >
          {t.label}
          {t.en && <span className="ml-1 hidden text-[10px] opacity-60 sm:inline">{t.en}</span>}
        </button>
      ))}
    </nav>
  );
}
