import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import BrandLogo from "@/components/brand-logo";
import SiteNav from "@/components/site-nav";
import { NAV_ITEMS } from "@/lib/nav";
import { PageContainer } from "@/components/layout/page-container";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

export const metadata: Metadata = {
  title: {
    default: "2K Card Lab | NBA 2K MyTEAM Database",
    template: "%s | 2K Card Lab",
  },
  description:
    "2K Card Lab 是 NBA 2K MyTEAM 中文数据平台，提供球员卡数据库、徽章、球员属性、市场行情分析和阵容构建工具。",
  applicationName: "2K Card Lab",
  openGraph: {
    title: "2K Card Lab | NBA 2K MyTEAM Database",
    description: "NBA 2K MyTEAM 中文数据平台：球员卡数据库、球员属性、市场行情与我的阵容。",
    siteName: "2K Card Lab",
    type: "website",
    images: [{ url: `${BASE}/brand/og-cover.png`, width: 1200, height: 312, alt: "2K Card Lab" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "2K Card Lab",
    description: "NBA 2K MyTEAM 中文数据平台",
    images: [`${BASE}/brand/og-cover.png`],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="flex min-h-screen flex-col">
        <SiteNav />
        <main className="flex-1">
          <PageContainer>{children}</PageContainer>
        </main>
        <footer className="mt-6 border-t border-court-600 bg-court-800/60">
          <PageContainer className="py-6 sm:py-7">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
              <Link href="/" aria-label="2K Card Lab" className="shrink-0">
                <BrandLogo variant="mark" height={22} className="opacity-80 transition hover:opacity-100" />
              </Link>
              <nav aria-label="页脚导航" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                {NAV_ITEMS.map((n) => (
                  <Link key={n.href} href={n.href} className="hover:text-accent">
                    {n.label}
                  </Link>
                ))}
              </nav>
              <p className="ml-auto text-[11px] text-slate-500">数据来自 2KDB 公开页面 · 仅供参考</p>
            </div>
            <p className="mt-4 max-w-4xl text-[11px] leading-5 text-slate-500">
              版权免责声明： 本站为 NBA2K 爱好者自制图鉴站点，完全非商用，不提供任何付费、广告、交易服务。页面中出现的卡牌原画、球员肖像、游戏素材、NBA 及 2K
              相关商标，版权归属 Take-Two、NBA 以及对应权利人所有。 素材仅用于玩家查阅、交流参考，无任何侵权意图。如版权方认为本站内容侵害您的权益，请联系
              <a href="mailto:ft050915@163.com" className="mx-1 text-slate-400 hover:text-accent">
                ft050915@163.com
              </a>
              ，我会第一时间删除相关内容。 本站球员数据仅供参考，不保证 100% 准确。
            </p>
          </PageContainer>
        </footer>
      </body>
    </html>
  );
}
