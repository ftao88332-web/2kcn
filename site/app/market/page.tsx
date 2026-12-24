import Link from "next/link";
import DataStamp from "@/components/data-stamp";
import { PageContainer, PageHeader, Section } from "@/components/layout/page-container";

/** 行情入口页：只呈现真实可用的行情与成交数据入口，
 *  尚未接入的榜单/曲线写清接入计划，不放任何占位或估算价格。 */
export default function MarketPage() {
  return (
    <PageContainer>
      <div className="space-y-4">
        <PageHeader
          eyebrow="MARKET"
          title="行情"
          description="全库行情快照与单卡成交记录的入口。价格取采集端生成的 prices.json 最新快照，成交取 Worker 成交库；没有可靠样本时宁可留空，也不展示估算值。"
          meta={<DataStamp />}
          actions={
            <Link href="/players/?sort=price" className="sk-btn sk-btn-primary sk-btn-sm">
              按价格浏览全库
            </Link>
          }
        />

        <Section title="现在能看什么" en="Available now">
          <ul className="grid gap-2 text-[12px] leading-5 text-muted sm:grid-cols-3">
            <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
              <p className="mb-0.5 font-medium text-ink/90">全库价格</p>
              卡库支持按主机价 / PC 价 / 综合价排序，也可按价格区间筛卡；价格取 prices.json 最新快照。
            </li>
            <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
              <p className="mb-0.5 font-medium text-ink/90">单卡成交</p>
              每张卡详情页有逐笔成交记录，主机端 / PC 端分开，可切近 24 小时与近 7 天，并标出样本量与最后一次成交时间。
            </li>
            <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
              <p className="mb-0.5 font-medium text-ink/90">快照新鲜度</p>
              页头显示行情快照时间；滞后 30 分钟、陈旧 6 小时会单独标黄，避免把旧价当现价。
            </li>
          </ul>
        </Section>

        <Section title="行情 2.0 正在接入" en="In progress" extra="只等真实成交样本够了就上线">
          <div className="space-y-3 text-[12px] leading-5 text-muted">
            <p>
              下面这些内容要等成交库的样本量和覆盖率稳定后再上线，上线前不放任何「估算价」「最低在售价」这类无法验证的数字：
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
                <p className="mb-0.5 font-medium text-ink/90">主机 / PC 两个价格池独立切换</p>
                两个平台不混算、不互相顶替，缺数据的平台明确标注。
              </li>
              <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
                <p className="mb-0.5 font-medium text-ink/90">今日 / 7 天 / 30 天窗口</p>
                成交笔数、成交额、均价、中位数、活跃卡数，按窗口分别统计。
              </li>
              <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
                <p className="mb-0.5 font-medium text-ink/90">成交榜单</p>
                成交最活跃、涨幅榜、跌幅榜、高价成交、预算好卡，全部基于真实成交记录。
              </li>
              <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
                <p className="mb-0.5 font-medium text-ink/90">价格覆盖率明示</p>
                两个价格池各自的覆盖张数与占比会直接写出来，不会让人误以为每张卡都有可靠价格。
              </li>
            </ul>
            <p className="text-[11px] text-slate-500">
              期间要看真实数据：
              <Link href="/players/?sort=price" className="ml-1 text-accent hover:underline">按价格排序看卡库</Link>
              <span className="mx-1">·</span>
              <Link href="/" className="text-accent hover:underline">首页行情速览</Link>
            </p>
          </div>
        </Section>
      </div>
    </PageContainer>
  );
}
