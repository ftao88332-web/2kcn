/** 拍卖徽章角标：这张卡成交时额外加了多少枚徽章（0 / 空 = 没加） */
export default function BadgeCount({ n, empty = "未加" }: { n?: number | null; empty?: string }) {
  if (n == null) return <span className="text-[11px] text-slate-600">—</span>;
  if (n <= 0) return <span className="text-[11px] text-slate-500">{empty}</span>;
  return (
    <span
      className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-300"
      title={`这张卡加了 ${n} 枚徽章`}
    >
      +{n}
    </span>
  );
}
