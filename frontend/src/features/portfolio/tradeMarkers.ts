import type { HoldingSummary, LotType } from "@/api/portfolio";

export interface TradeMarker {
  lotId: string;
  symbol: string;
  type: LotType;
  tradedOn: string;
  quantity: number;
  // Trade price per unit in base currency (fees excluded), so it sits on the unit-price axis.
  priceBase: number;
  // Cost for a BUY, proceeds for a SELL, in base currency.
  amountBase: number;
  // BUY: change from the trade price to today's price; null when unpriced or closed.
  returnPct: number | null;
  // BUY: today's base price per unit and what this lot's units gained or lost at it (fees excluded, like returnPct).
  currentPrice: number | null;
  changeBase: number | null;
  // SELL: the sale's realized P&L, when the summary carries it.
  realizedPnl: number | null;
}

/** Today's base-currency price per unit, derived from the valuation so FX is already applied. */
function currentBasePrice(row: HoldingSummary): number | null {
  const qty = Number(row.holding.netQuantity);
  if (row.currentValue == null || !(qty > 0)) return null;
  return Number(row.currentValue) / qty;
}

/** Every trade of [rows] dated within [from, to] (ISO dates, inclusive), oldest first. */
export function tradesInRange(rows: HoldingSummary[], from: string, to: string): TradeMarker[] {
  const out: TradeMarker[] = [];
  for (const row of rows) {
    const now = currentBasePrice(row);
    for (const lot of row.holding.lots) {
      if (lot.tradedOn < from || lot.tradedOn > to) continue;
      // Trimmed so FX float noise never widens the price formatting to 20 decimals.
      const priceBase = Number((Number(lot.unitPrice) * Number(lot.fxRateToBase)).toPrecision(10));
      const isPricedBuy = lot.type === "BUY" && now != null && priceBase > 0;
      out.push({
        lotId: lot.id,
        symbol: row.holding.symbol,
        type: lot.type,
        tradedOn: lot.tradedOn,
        quantity: Number(lot.quantity),
        priceBase,
        amountBase: Number(lot.amountBase),
        returnPct: isPricedBuy ? (now / priceBase - 1) * 100 : null,
        currentPrice: isPricedBuy ? now : null,
        changeBase: isPricedBuy ? Number(lot.quantity) * (now - priceBase) : null,
        realizedPnl: lot.type === "SELL" && lot.realizedPnl != null ? Number(lot.realizedPnl) : null,
      });
    }
  }
  return out.sort((a, b) => a.tradedOn.localeCompare(b.tradedOn));
}

/** Trades of [rows] grouped onto the chart's sample dates: each trade lands on the first sample on or after
 *  its date, so coarse "all time" sampling still shows every trade. Trades outside the range are dropped. */
export function bucketTrades(rows: HoldingSummary[], sampleDates: string[]): Map<string, TradeMarker[]> {
  const buckets = new Map<string, TradeMarker[]>();
  if (sampleDates.length === 0) return buckets;
  for (const marker of tradesInRange(rows, sampleDates[0], sampleDates[sampleDates.length - 1])) {
    const date = sampleDates[lowerBound(sampleDates, marker.tradedOn)];
    const list = buckets.get(date);
    if (list) list.push(marker);
    else buckets.set(date, [marker]);
  }
  return buckets;
}

function lowerBound(sorted: string[], key: string): number {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Quantity-weighted average trade price of one side of a bucket; null when the side is empty. */
export function averagePrice(trades: TradeMarker[], type: LotType): number | null {
  let qty = 0;
  let notional = 0;
  for (const t of trades) {
    if (t.type !== type) continue;
    qty += t.quantity;
    notional += t.quantity * t.priceBase;
  }
  return qty > 0 ? notional / qty : null;
}

export function sideAmount(trades: TradeMarker[], type: LotType): number {
  return trades.reduce((acc, t) => (t.type === type ? acc + t.amountBase : acc), 0);
}

/** One tick per month (thinned to at most [maxTicks]) for long ranges; without it the "MMM yy" labels repeat
 *  whenever recharts picks two samples of the same month. */
export function monthTicks(dates: string[], maxTicks = 12): string[] {
  const firsts: string[] = [];
  let lastMonth = "";
  for (const d of dates) {
    const month = d.slice(0, 7);
    if (month !== lastMonth) {
      firsts.push(d);
      lastMonth = month;
    }
  }
  const step = Math.max(1, Math.ceil(firsts.length / maxTicks));
  return firsts.filter((_, i) => i % step === 0);
}
