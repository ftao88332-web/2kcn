/** 卡种 / 系列标记：全站唯一的系列图标入口。
 *  形状与配色对齐游戏里的宝石档位（八边形宝石 + 独立主题标记），
 *  统一 24×24 viewBox、统一描边与高光方向，避免各页各画一套「彩色圆点」。
 *  若后续拿到官方素材包，只需替换本文件内部实现，调用方无需改动。
 *
 *  注意：这里是 2K 原版档位的几何示意，不是官方位图素材；
 *  官方 PNG 到位后请在本文件内切换为 <img src=官方素材>，并保留同样尺寸与留白。
 */
import { TIER_CN, TIER_COLOR } from "@/lib/i18n";

function mix(hex: string, to: string, amt: number): string {
  const a = hex.replace("#", "");
  const b = to.replace("#", "");
  const ai = [parseInt(a.slice(0, 2), 16), parseInt(a.slice(2, 4), 16), parseInt(a.slice(4, 6), 16)];
  const bi = [parseInt(b.slice(0, 2), 16), parseInt(b.slice(2, 4), 16), parseInt(b.slice(4, 6), 16)];
  const out = ai.map((v, i) => Math.round(v + (bi[i] - v) * amt));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** 特殊主题档位：不走宝石造型，各有独立标记 */
const SPECIAL = new Set([14, 15, 17, 21]);

export default function SeriesIcon({
  tier,
  size = 18,
  className = "",
  title,
}: {
  tier: number;
  size?: number;
  className?: string;
  title?: string;
}) {
  const color = TIER_COLOR[tier] ?? "#A3ADBC";
  const light = mix(color, "#FFFFFF", 0.6);
  const dark = mix(color, "#000000", 0.42);
  const label = title ?? TIER_CN[tier] ?? `tier ${tier}`;
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    className,
    role: "img" as const,
    "aria-label": label,
  };

  // 像素
  if (tier === 14) {
    const cells = [
      [4, 4], [12, 4], [20, 4],
      [8, 8], [16, 8],
      [4, 12], [12, 12], [20, 12],
      [8, 16], [16, 16],
      [4, 20], [12, 20], [20, 20],
    ];
    return (
      <svg {...common}>
        {cells.map(([x, y], i) => (
          <rect key={i} x={x - 1.8} y={y - 1.8} width="3.6" height="3.6" rx="0.6"
            fill={i % 3 === 0 ? light : i % 3 === 1 ? color : dark} />
        ))}
      </svg>
    );
  }

  // 熔岩
  if (tier === 15) {
    return (
      <svg {...common}>
        <path d="M12 2.5c3.4 4.2 2.1 6.1 4.2 8.1 2.3 2.2 2.4 5.4 0.3 7.6-2.4 2.5-6.6 2.4-8.9-0.2-2.2-2.5-1.7-5.7 0.7-7.8 1.1-1 1.9-2.3 1.9-4.1 0-1.2 0.7-2.5 1.8-3.6z"
          fill={color} stroke={dark} strokeWidth="1.1" strokeLinejoin="round" />
        <path d="M12 9.5c1.6 2 1.1 3 2 4 1 1.1 1 2.6 0 3.6-1.2 1.2-3.2 1.1-4.2-0.2-1-1.2-0.8-2.7 0.3-3.7 0.6-0.5 1-1.1 1-2 0-0.6 0.4-1.2 0.9-1.7z"
          fill={light} opacity="0.9" />
      </svg>
    );
  }

  // 伽马
  if (tier === 17) {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="2.6" fill={light} stroke={dark} strokeWidth="1" />
        {[0, 120, 240].map((deg) => (
          <path key={deg} d="M12 9.4 L12 2.6 A9.4 9.4 0 0 1 20.2 7.3 Z"
            fill={color} stroke={dark} strokeWidth="0.9" strokeLinejoin="round"
            transform={`rotate(${deg} 12 12)`} />
        ))}
      </svg>
    );
  }

  // G.O.A.T.
  if (tier === 21) {
    return (
      <svg {...common}>
        <path d="M3 8.4l4.1 3.2L12 4l4.9 7.6L21 8.4l-1.7 10.1H4.7z"
          fill={color} stroke={dark} strokeWidth="1.1" strokeLinejoin="round" />
        <rect x="5.4" y="18.8" width="13.2" height="2.4" rx="1" fill={light} />
        <circle cx="12" cy="13.6" r="1.6" fill={light} />
      </svg>
    );
  }

  // 宝石档位（金 / 翡翠 / 蓝宝石 / 红宝石 / 紫水晶 / 钻石 / 粉钻 / 银河欧泊 / 暗物质…）
  const gid = `series-gem-${tier}`;
  return (
    <svg {...common}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0.2" y2="1">
          <stop offset="0%" stopColor={light} />
          <stop offset="52%" stopColor={color} />
          <stop offset="100%" stopColor={dark} />
        </linearGradient>
      </defs>
      <path d="M7.2 2.4h9.6l4.8 4.8v9.6l-4.8 4.8H7.2l-4.8-4.8V7.2z"
        fill={`url(#${gid})`} stroke={dark} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M7.2 2.4h9.6l4.8 4.8H2.4z" fill={light} opacity="0.5" />
      <path d="M8.6 6.4h6.8l3.4 3.4v4.4l-3.4 3.4H8.6l-3.4-3.4V9.8z"
        fill="none" stroke={light} strokeWidth="0.9" opacity="0.65" />
    </svg>
  );
}

/** 系列图标 + 名称的小标签，卡片、详情页、筛选器共用同一种排版。 */
export function SeriesTag({
  tier,
  label,
  className = "",
  size = 14,
}: {
  tier?: number | null;
  label?: string | null;
  className?: string;
  size?: number;
}) {
  if (tier == null && !label) return null;
  const color = tier != null ? TIER_COLOR[tier] ?? "#A3ADBC" : "#A3ADBC";
  const text = label ?? (tier != null ? TIER_CN[tier] ?? `T${tier}` : "");
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold leading-none ${className}`}
      style={{ color, borderColor: `${color}55`, background: `${color}14` }}
      title={text}
    >
      {tier != null && <SeriesIcon tier={tier} size={size} />}
      <span className="truncate">{text}</span>
    </span>
  );
}

/** 是否为独立主题标记（像素/熔岩/伽马/G.O.A.T.） */
export function isSpecialTier(tier: number): boolean {
  return SPECIAL.has(tier);
}
