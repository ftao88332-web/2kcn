/** 卡库筛选：全站唯一的一套筛选 / 选项生成逻辑。
 *  - 选项全部从真实卡片数据生成，不写死赛季、系列、卡包列表
 *  - 品质(tier)、赛季(collection)、系列(theme)、球队(team)、位置(pos) 是独立字段
 *  - 数据里没有「卡包」字段，因此不提供卡包筛选，也不伪造选项
 */
import type { QueryCard } from "@/lib/services/cards";
import { positionsOf } from "@/lib/services/cards";

export type CardFilters = {
  q: string;
  pos: string[];
  tier: number[];
  season: string;
  series: string;
  team: string;
  minOvr: number | null;
  maxOvr: number | null;
  minBadges: number | null;
};

export const emptyFilters = (): CardFilters => ({
  q: "",
  pos: [],
  tier: [],
  season: "",
  series: "",
  team: "",
  minOvr: null,
  maxOvr: null,
  minBadges: null,
});

export const POSITIONS = ["PG", "SG", "SF", "PF", "C"] as const;

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase();

export function applyCardFilters(list: QueryCard[], f: CardFilters, onlyIds?: Set<number> | null): QueryCard[] {
  const kw = norm(f.q).trim();
  return list.filter((c) => {
    if (onlyIds && !onlyIds.has(c.id)) return false;
    if (f.pos.length && !f.pos.some((p) => positionsOf(c).includes(p))) return false;
    if (f.tier.length && !f.tier.includes(c.tier ?? -1)) return false;
    if (f.season && c.collection !== f.season) return false;
    if (f.series && c.theme !== f.series) return false;
    if (f.team && c.team !== f.team) return false;
    if (f.minOvr != null && (c.overall ?? 0) < f.minOvr) return false;
    if (f.maxOvr != null && (c.overall ?? 0) > f.maxOvr) return false;
    if (f.minBadges != null && (c.badge_count ?? 0) < f.minBadges) return false;
    if (kw && ![c.name, c.team, c.theme, c.collection].some((v) => norm(v).includes(kw))) return false;
    return true;
  });
}

export type FilterOptions = {
  tiers: { value: number; label: string; count: number }[];
  seasons: { value: string; count: number }[];
  series: { value: string; count: number }[];
  teams: { value: string; count: number }[];
  positions: { value: string; count: number }[];
  ovrRange: [number, number];
  badgeMax: number;
};

/** 选项与计数全部来自当前卡片集合（赛季 / 系列联动收敛）。 */
export function buildFilterOptions(list: QueryCard[], f: CardFilters): FilterOptions {
  const tierMap = new Map<number, number>();
  const teamMap = new Map<string, number>();
  const seasonMap = new Map<string, number>();
  const seriesMap = new Map<string, number>();
  const posMap = new Map<string, number>();
  let minOvr = Infinity;
  let maxOvr = -Infinity;
  let badgeMax = 0;

  for (const c of list) {
    if (c.tier != null) tierMap.set(c.tier, (tierMap.get(c.tier) ?? 0) + 1);
    if (c.team) teamMap.set(c.team, (teamMap.get(c.team) ?? 0) + 1);
    if (c.collection) seasonMap.set(c.collection, (seasonMap.get(c.collection) ?? 0) + 1);
    // 系列跟随已选赛季收敛
    if (c.theme && (!f.season || c.collection === f.season)) {
      seriesMap.set(c.theme, (seriesMap.get(c.theme) ?? 0) + 1);
    }
    for (const p of positionsOf(c)) posMap.set(p, (posMap.get(p) ?? 0) + 1);
    if (c.overall != null) {
      minOvr = Math.min(minOvr, c.overall);
      maxOvr = Math.max(maxOvr, c.overall);
    }
    if (c.badge_count != null) badgeMax = Math.max(badgeMax, c.badge_count);
  }

  return {
    tiers: [...tierMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([value, count]) => ({ value, count, label: String(value) })),
    seasons: [...seasonMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count })),
    series: [...seriesMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count })),
    teams: [...teamMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count })),
    positions: POSITIONS.map((p) => ({ value: p, count: posMap.get(p) ?? 0 })),
    ovrRange: [Number.isFinite(minOvr) ? minOvr : 0, Number.isFinite(maxOvr) ? maxOvr : 99],
    badgeMax,
  };
}

export type FilterTag = { key: string; label: string; clear: () => void };

export function filterTags(f: CardFilters, set: (next: CardFilters) => void, tierLabel: (t: number) => string): FilterTag[] {
  const tags: FilterTag[] = [];
  if (f.q.trim()) tags.push({ key: "q", label: `关键词「${f.q.trim()}」`, clear: () => set({ ...f, q: "" }) });
  for (const p of f.pos) tags.push({ key: `pos-${p}`, label: `位置 ${p}`, clear: () => set({ ...f, pos: f.pos.filter((x) => x !== p) }) });
  for (const t of f.tier) tags.push({ key: `tier-${t}`, label: `品质 ${tierLabel(t)}`, clear: () => set({ ...f, tier: f.tier.filter((x) => x !== t) }) });
  if (f.season) tags.push({ key: "season", label: `赛季 ${f.season}`, clear: () => set({ ...f, season: "", series: "" }) });
  if (f.series) tags.push({ key: "series", label: `系列 ${f.series}`, clear: () => set({ ...f, series: "" }) });
  if (f.team) tags.push({ key: "team", label: `球队 ${f.team}`, clear: () => set({ ...f, team: "" }) });
  if (f.minOvr != null || f.maxOvr != null) {
    tags.push({
      key: "ovr",
      label: `OVR ${f.minOvr ?? "不限"}–${f.maxOvr ?? "不限"}`,
      clear: () => set({ ...f, minOvr: null, maxOvr: null }),
    });
  }
  if (f.minBadges != null) tags.push({ key: "badges", label: `徽章 ≥ ${f.minBadges}`, clear: () => set({ ...f, minBadges: null }) });
  return tags;
}

/** 数值输入：空串 → null，非法值 → null */
export function toInt(v: string): number | null {
  const n = Number(v.trim());
  return v.trim() === "" || !Number.isFinite(n) ? null : Math.trunc(n);
}
