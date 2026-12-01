"use client";

import iconsJson from "@/data/badge_icons.json";
import { levelOf } from "@/lib/services/badges";

const ICONS = iconsJson as unknown as Record<string, string>;
const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

/** 单个徽章图标：原版图案 + 等级描边；没有图时用统一占位（首字母 + 等级色）。 */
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
  const color = lv?.color ?? "#64748B";
  const src = ICONS[badgeId];
  const px =
    size === "lg"
      ? "h-[60px] w-[60px] max-sm:h-[44px] max-sm:w-[44px]"
      : size === "sm"
        ? "h-8 w-8"
        : "h-[52px] w-[52px] max-sm:h-[44px] max-sm:w-[44px]";
  return (
    <span
      className={`relative grid shrink-0 place-items-center rounded-lg border ${px}`}
      style={{ borderColor: `${color}88`, background: `${color}14` }}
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
