"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Menu, Star, X } from "lucide-react";
import BrandLogo from "@/components/brand-logo";
import GlobalSearch from "@/components/global-search";
import DataStamp from "@/components/data-stamp";
import { useFavorites } from "@/lib/use-favorites";
import { NAV_ITEMS } from "@/lib/nav";

const isActive = (pathname: string | null, href: string) => {
  const p = pathname ?? "/";
  if (href === "/") return p === "/";
  return p === href || p.startsWith(href);
};

/** 全局导航：统一 Logo、导航高度、悬停与当前页高亮，移动端折叠。 */
export default function SiteNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { favs } = useFavorites();

  // 路由变化后自动收起移动端菜单
  useEffect(() => setOpen(false), [pathname]);

  // 打开菜单时锁滚动
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-court-600 bg-court-800/95 backdrop-blur-md">
      <div className="sk-container flex h-16 items-center gap-2">
        <Link href="/" className="mr-1 flex shrink-0 items-center gap-2" aria-label="2K Card Lab 首页">
          <BrandLogo variant="mark" height={30} />
        </Link>

        <nav aria-label="主导航" className="hidden h-16 items-stretch md:flex">
          {NAV_ITEMS.map((n) => {
            const on = isActive(pathname, n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={on ? "page" : undefined}
                className={`relative flex items-center px-3 text-[13px] font-medium transition-colors ${
                  on ? "text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {n.label}
                <span
                  className={`absolute inset-x-2 bottom-0 h-[2px] rounded-full transition-opacity ${
                    on ? "bg-accent opacity-100" : "opacity-0"
                  }`}
                />
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <div className="hidden w-[200px] lg:block xl:w-[260px]">
            <GlobalSearch />
          </div>
          <Link
            href="/players/?fav=1"
            className="hidden items-center gap-1.5 rounded-md border border-court-600 px-2 py-1.5 text-xs text-muted transition hover:border-amber-400/50 hover:text-amber-300 sm:inline-flex"
            title="查看我的收藏"
          >
            <Star size={13} className={favs.length ? "fill-amber-300 text-amber-300" : ""} />
            <span className="hidden xl:inline">收藏</span>
            {favs.length > 0 && <span className="font-mono text-[10px] text-amber-300">{favs.length}</span>}
          </Link>
          <span className="hidden md:inline">
            <DataStamp />
          </span>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={open ? "关闭菜单" : "打开菜单"}
            className="grid h-9 w-9 place-items-center rounded-md border border-court-600 text-muted transition hover:text-ink md:hidden"
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {open && (
        <div className="sk-fade-in border-t border-court-600 bg-court-800 md:hidden">
          <div className="sk-container space-y-3 py-3">
            <GlobalSearch />
            <nav aria-label="移动端导航" className="grid gap-1">
              {NAV_ITEMS.map((n) => {
                const on = isActive(pathname, n.href);
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    aria-current={on ? "page" : undefined}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm transition ${
                      on
                        ? "border-accent/50 bg-accent/10 font-semibold text-accent"
                        : "border-transparent text-ink hover:bg-court-650"
                    }`}
                  >
                    <span>{n.label}</span>
                    <span className="text-[10px] text-muted">{n.desc}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="flex items-center justify-between border-t border-court-600 pt-3">
              <Link href="/players/?fav=1" className="sk-btn sk-btn-sm">
                <Star size={13} /> 我的收藏 {favs.length ? `(${favs.length})` : ""}
              </Link>
              <DataStamp />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
