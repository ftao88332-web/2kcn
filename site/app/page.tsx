import Link from "next/link";
import cards from "@/data/cards_index.json";
import { IndexCard } from "@/lib/core";
import CardTile from "@/components/card-tile";
import GlobalSearch from "@/components/global-search";
import BrandLogo from "@/components/brand-logo";
import MarketTicker from "@/components/market-ticker";
import MarketHot from "@/components/market-hot";
import HomeFavorites from "@/components/home-favorites";

const ALL = cards as unknown as IndexCard[];

export default function Home() {
  const latest = ALL.slice()
    .sort((a, b) => (b.released_at ?? "").localeCompare(a.released_at ?? "") || (b.overall ?? 0) - (a.overall ?? 0))
    .slice(0, 10);
  const topOvr = ALL.slice(0, 12);
  const playerCount = new Set(ALL.map((c) => c.name)).size;
  const newest = ALL.reduce((m, c) => ((c.released_at ?? "") > m ? (c.released_at as string) : m), "");

  return (
    <div className="space-y-8">
      {/* 品牌头 + 搜索 + 数据统计 */}
      <section className="rounded-2xl border border-court-600 bg-court-800 p-6">
        <BrandLogo variant="full" height={64} className="mb-3" />
        <h1 className="mt-2 text-2xl font-black leading-tight text-white sm:text-3xl">
          NBA 2K MyTEAM 数据平台
        </h1>
        <div className="mt-4 max-w-xl"><GlobalSearch /></div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            { label: "球员卡", value: ALL.length },
            { label: "球员", value: playerCount },
            { label: "最新入库", value: newest || "-" },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-court-600 bg-court-700/50 px-3 py-2.5">
              <p className="text-[11px] text-muted">{s.label}</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-ink">{s.value}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 一条市场动态（原来的市场概览两张表压成一行） */}
      <MarketTicker />

      {/* 最新卡片：首页视觉中心，直接上卡片墙 */}
      <section>
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-2xl font-black tracking-tight text-white">最新卡片</h2>
          <span className="text-[11px] text-slate-500">按入库时间 · 含卡面与实时价格</span>
          <Link href="/cards/" className="ml-auto text-xs text-accent hover:underline">进入卡库 →</Link>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {latest.map((c) => <CardTile key={c.id} card={c} />)}
        </div>
      </section>

      {/* 市场热门卡片（依据真实成交榜，数据不足不显示） */}
      <MarketHot />

      <HomeFavorites />

      {/* 高总评卡片 */}
      <section>
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-lg font-bold text-white">高总评卡片</h2>
          <span className="text-[11px] text-slate-500">综合总评最高的 12 张</span>
          <Link href="/players/" className="ml-auto text-xs text-accent hover:underline">按总评筛选 →</Link>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {topOvr.map((c) => <CardTile key={c.id} card={c} />)}
        </div>
      </section>
    </div>
  );
}
