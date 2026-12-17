import Link from "next/link";
import DataStamp from "@/components/data-stamp";
import { PageContainer, PageHeader, Section } from "@/components/layout/page-container";
import { EmptyState } from "@/components/states";

/** 市场入口页：独立市场页按需求下线后保留导航入口，
 *  这里只给明确的维护状态与真实跳转，不放任何占位行情数据。 */
export default function MarketPage() {
  return (
    <PageContainer>
      <div className="space-y-4">
        <PageHeader
          eyebrow="MARKET"
          title="市场"
          description="独立市场页（全站在售挂单 + 行情图表）已按要求下线，正在按统一设计系统改版。改版完成前这里只提供维护状态与真实入口，不展示任何占位行情。"
          meta={<span className="text-[11px] text-slate-500">维护状态 · 不放占位行情</span>}
          actions={
            <Link href="/players/?sort=price" className="sk-btn sk-btn-primary sk-btn-sm">
              按价格浏览全库
            </Link>
          }
        />

        <Section title="维护中" en="Maintenance" extra="不提供虚构行情数据">
          <EmptyState
            icon={<span className="font-mono text-[15px] text-warning">!</span>}
            title="市场页正在改版"
            description={
              <>
                原有的独立市场页已于上一轮下线：站内不再保留「全站在售挂单」页与「行情图表」页。
                新的市场页会直接复用卡库的卡片、筛选与表格组件，数据仍来自 Worker 的成交库与 prices.json，
                改版完成前不做任何模拟数据展示。
              </>
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link href="/players/?sort=price" className="sk-btn sk-btn-sm">
                  按综合价排序看卡库
                </Link>
                <Link href="/" className="sk-btn sk-btn-ghost sk-btn-sm">
                  回首页行情快照
                </Link>
              </div>
            }
          />
        </Section>

        <Section title="现在能看什么" en="Available now">
          <ul className="grid gap-2 text-[12px] leading-5 text-muted sm:grid-cols-3">
            <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
              <p className="mb-0.5 font-medium text-ink/90">全库价格</p>
              卡库支持按主机价 / PC 价 / 综合价排序，价格取 prices.json 最新快照。
            </li>
            <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
              <p className="mb-0.5 font-medium text-ink/90">单卡成交</p>
              每张卡的详情页有逐笔成交历史，分主机端 / PC 端与近 24 小时 / 近 7 天。
            </li>
            <li className="rounded-lg border border-court-600/70 bg-court-900/40 px-3 py-2">
              <p className="mb-0.5 font-medium text-ink/90">行情快照</p>
              首页顶部与导航右侧显示行情快照时间；数据滞后或陈旧会单独标出。
            </li>
          </ul>
        </Section>
      </div>
    </PageContainer>
  );
}
