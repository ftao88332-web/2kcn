"use client";

import iconsJson from "@/data/badge_icons.json";
import hofIconsJson from "@/data/badge_hof_icons.json";
import { levelOf } from "@/lib/services/badges";

const ICONS = iconsJson as unknown as Record<string, string>;
const HOF_ICONS = hofIconsJson as unknown as Record<string, string>;
const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

/** 单个徽章图标：原版图案 + 等级描边；没有图时用统一占位（首字母 + 等级色）。
 *  名人堂(level 4)直接用重着色后的紫色图案，而不是靠描边区分。 */
export default function BadgeIcon({
  badgeId,
  tier,
  name,
  size = "md",
}: {
  badgeId: string;
  tier?: number | null;
  name?: string;
  size?: "sm" | "md" | "lg";
}) {
  const lv = levelOf(tier ?? undefined);
  const color = lv?.color ?? "#7E8899";
  const src = (lv?.tier === 4 ? HOF_ICONS[badgeId] : undefined) || ICONS[badgeId];
  const px =
    size === "lg"
      ? "h-[60px] w-[60px] max-sm:h-[44px] max-sm:w-[44px]"
      : size === "sm"
        ? "h-8 w-8"
        : "h-[52px] w-[52px] max-sm:h-[44px] max-sm:w-[44px]";
  return (
    <span
      className={`relative grid shrink-0 place-items-center rounded-md border ${px}`}
      style={src ? { borderColor: "#293343", background: "rgba(21,27,38,0.7)" } : { borderColor: `${color}88`, background: `${color}14` }}
      title={name}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src.startsWith("http") ? src : `${BASE}${src}`}
          alt=""
          draggable={false}
          className="h-full w-full object-contain p-1"
        />
      ) : (
        <span className="max-w-full truncate px-0.5 text-[11px] font-black leading-none" style={{ color }}>
          {(name ?? badgeId).slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
