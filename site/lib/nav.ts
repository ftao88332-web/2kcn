/** 全站导航配置：服务端布局与客户端导航共用，不放在 "use client" 文件里。 */
export const NAV_ITEMS = [
  { href: "/", label: "首页", desc: "数据总览与最新卡片" },
  { href: "/players/", label: "球员卡库", desc: "检索、筛选与排序" },
  { href: "/market/", label: "市场", desc: "行情快照与在售（维护中）" },
  { href: "/rankings/", label: "我的排名", desc: "按位置给球员排名" },
  { href: "/compare/", label: "球员比较", desc: "2～4 张卡逐项对比" },
  { href: "/lineup/", label: "阵容构建", desc: "15 人轮换与造价估算" },
] as const;
