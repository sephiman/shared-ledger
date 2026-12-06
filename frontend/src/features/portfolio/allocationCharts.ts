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
