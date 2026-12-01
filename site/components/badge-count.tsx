/** 拍卖徽章角标：这张卡成交时额外加了多少枚徽章（0 / 空 = 没加）
 *  统一用名人堂紫，避免金色与「金徽章」混淆 */
const HOF = "#A78BFA";

export default function BadgeCount({ n, empty = "未加" }: { n?: number | null; empty?: string }) {
  if (n == null) return <span className="text-[11px] text-slate-600">—</span>;
  if (n <= 0) return <span className="text-[11px] text-slate-500">{empty}</span>;
  return (
    <span
      className="inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-bold"
      style={{ borderColor: `${HOF}66`, background: `${HOF}1A`, color: "#C4B5FD" }}
      title={`这张卡加了 ${n} 枚徽章`}
    >
      +{n}
    </span>
  );
}
