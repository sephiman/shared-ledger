import type { HoldingSummary } from "@/api/portfolio";

export interface AllocationBar {
  name: string;
  value: number;
  // Percentage points of the chart's total (12.3 = 12.3 %).
  share: number;
  // Names folded into this bar; only set on the "others" bucket.
  members?: string[];
}

/** Positive items sorted by value, with everything under [minShare] % folded into one [othersLabel] bar —
 *  unless only one item would fold, which then keeps its own name. */
export function allocationBars(
  items: { name: string; value: number }[],
  othersLabel: string,
  minShare = 1,
): AllocationBar[] {
  const positive = items.filter((i) => i.value > 0);
  const total = positive.reduce((acc, i) => acc + i.value, 0);
  if (total <= 0) return [];
  const bars = positive
    .map((i) => ({ name: i.name, value: i.value, share: (i.value / total) * 100 }))
    .sort((a, b) => b.value - a.value);
  const small = bars.filter((b) => b.share < minShare);
  if (small.length < 2) return bars;
  const big = bars.filter((b) => b.share >= minShare);
  const value = small.reduce((acc, b) => acc + b.value, 0);
  return [...big, { name: othersLabel, value, share: (value / total) * 100, members: small.map((b) => b.name) }];
}

export interface PnlContribution {
  symbol: string;
  realized: number;
  unrealized: number;
  total: number;
}

/** Lifetime realized + unrealized P&L per holding, best first. Holdings with nothing to show (under half a
 *  unit either way) are left out; an unpriced holding contributes its realized part only. */
export function pnlContributions(rows: HoldingSummary[]): PnlContribution[] {
  return rows
    .map((r) => {
      const realized = Number(r.realizedPnl);
      const unrealized = r.unrealizedPnl == null ? 0 : Number(r.unrealizedPnl);
      return { symbol: r.holding.symbol, realized, unrealized, total: realized + unrealized };
    })
    .filter((c) => Math.abs(c.realized) >= 0.5 || Math.abs(c.unrealized) >= 0.5)
    .sort((a, b) => b.total - a.total);
}

const RED = [239, 68, 68];
const NEUTRAL = [71, 85, 105];
const GREEN = [34, 197, 94];

/** Diverging fill for a return in percentage points: red at −[cap] or worse, slate at 0, green at +[cap]. */
export function returnColor(pct: number | null, cap = 50): string {
  if (pct == null || !Number.isFinite(pct)) return `rgb(${NEUTRAL.join(",")})`;
  const t = Math.max(-1, Math.min(1, pct / cap));
  const to = t < 0 ? RED : GREEN;
  const k = Math.abs(t);
  const mix = NEUTRAL.map((c, i) => Math.round(c + (to[i] - c) * k));
  return `rgb(${mix.join(",")})`;
}

// A type alias, not an interface, so it satisfies recharts' index-signature data type.
export type TreemapTile = {
  name: string;
  assetClass: string;
  value: number;
  // Percentage points of the treemap's total.
  share: number;
  unrealized: number | null;
  unrealizedPct: number | null;
  // Symbols folded into this tile; only set on an "others" tile.
  members?: string[];
};

/** Treemap tiles grouped by asset class. Within each class, holdings under [minShare] % of the whole view fold
 *  into one [othersLabel] tile (again only when at least two would), whose unrealized % is over their joint cost. */
export function treemapGroups(
  rows: HoldingSummary[],
  othersLabel: string,
  minShare = 1,
): { assetClass: string; value: number; tiles: TreemapTile[] }[] {
  const priced = rows.filter((r) => r.currentValue != null && Number(r.currentValue) > 0);
  const total = priced.reduce((acc, r) => acc + Number(r.currentValue), 0);
  if (total <= 0) return [];
  const byClass = new Map<string, TreemapTile[]>();
  for (const r of priced) {
    const value = Number(r.currentValue);
    const tile: TreemapTile = {
      name: r.holding.symbol,
      assetClass: r.holding.assetClass,
      value,
      share: (value / total) * 100,
      unrealized: r.unrealizedPnl == null ? null : Number(r.unrealizedPnl),
      unrealizedPct: r.unrealizedPnlPct == null ? null : Number(r.unrealizedPnlPct) * 100,
    };
    byClass.set(tile.assetClass, [...(byClass.get(tile.assetClass) ?? []), tile]);
  }
  return [...byClass.entries()]
    .map(([assetClass, tiles]) => {
      const sorted = tiles.sort((a, b) => b.value - a.value);
      const small = sorted.filter((t) => t.share < minShare);
      const kept = small.length < 2 ? sorted : sorted.filter((t) => t.share >= minShare);
      if (small.length >= 2) {
        const value = small.reduce((acc, t) => acc + t.value, 0);
        const unrealized = small.reduce((acc, t) => acc + (t.unrealized ?? 0), 0);
        const cost = value - unrealized;
        kept.push({
          name: othersLabel,
          assetClass,
          value,
          share: (value / total) * 100,
          unrealized,
          unrealizedPct: cost > 0 ? (unrealized / cost) * 100 : null,
          members: small.map((t) => t.name),
        });
      }
      return { assetClass, value: kept.reduce((acc, t) => acc + t.value, 0), tiles: kept };
    })
    .sort((a, b) => b.value - a.value);
}
