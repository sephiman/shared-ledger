import type { HoldingAssetClass, HoldingSummary } from "@/api/portfolio";

export interface DrawdownPoint {
  date: string;
  // Percentage points below the running peak, ≤ 0 (−12.5 = 12.5 % under the peak).
  drawdown: number;
}

export interface DrawdownStats {
  points: DrawdownPoint[];
  max: number;
  maxDate: string | null;
  current: number;
  // Longest peak-to-recovery stretch in days; an unrecovered stretch counts up to the last date.
  longestDays: number;
  longestRecovered: boolean;
}

const DAY_MS = 86_400_000;

/** Drawdown of a cumulative-return curve given in percentage points (TWR: 0 at the start, 12.3 = +12.3 %). */
export function drawdowns(series: { date: string; twr: number }[]): DrawdownStats {
  let peak = 0;
  let peakDate = "";
  let underwater = false;
  let max = 0;
  let maxDate: string | null = null;
  let longestDays = 0;
  let longestRecovered = true;
  const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
  const points = series.map(({ date, twr }) => {
    const factor = 1 + twr / 100;
    if (!peakDate || factor >= peak) {
      // Back at (or above) the high: a drawdown stretch, if one was open, has recovered.
      if (underwater && days(peakDate, date) > longestDays) {
        longestDays = days(peakDate, date);
        longestRecovered = true;
      }
      peak = factor;
      peakDate = date;
      underwater = false;
      return { date, drawdown: 0 };
    }
    underwater = true;
    const dd = peak > 0 ? (factor / peak - 1) * 100 : 0;
    if (dd < max) {
      max = dd;
      maxDate = date;
    }
    return { date, drawdown: dd };
  });
  const last = points[points.length - 1];
  if (underwater && last && days(peakDate, last.date) > longestDays) {
    longestDays = days(peakDate, last.date);
    longestRecovered = false;
  }
  return { points, max, maxDate, current: last?.drawdown ?? 0, longestDays, longestRecovered };
}

export interface MonthlyFlow {
  month: string; // YYYY-MM
  buys: number;
  sells: number;
  // Net (buys − sells) per asset class present in the data.
  byClass: Partial<Record<HoldingAssetClass, number>>;
}

/** Money put in (buys) and taken out (sales) per calendar month within [from, to], in base currency. Every month
 *  of the span is present, so quiet months show as gaps in the bars rather than disappearing. */
export function monthlyFlows(rows: HoldingSummary[], from: string, to: string): MonthlyFlow[] {
  const months = new Map<string, MonthlyFlow>();
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonth(m)) {
    months.set(m, { month: m, buys: 0, sells: 0, byClass: {} });
  }
  for (const row of rows) {
    const cls = row.holding.assetClass;
    for (const lot of row.holding.lots) {
      if (lot.tradedOn < from || lot.tradedOn > to) continue;
      const entry = months.get(lot.tradedOn.slice(0, 7));
      if (!entry) continue;
      const amount = Number(lot.amountBase);
      if (lot.type === "BUY") entry.buys += amount;
      else entry.sells += amount;
      entry.byClass[cls] = (entry.byClass[cls] ?? 0) + (lot.type === "BUY" ? amount : -amount);
    }
  }
  return [...months.values()];
}

function nextMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export interface FeeRow {
  symbol: string;
  trades: number;
  // Gross traded value (quantity × price) in base currency.
  volume: number;
  fees: number;
}

/** Fees paid on every trade (buys and sales) of [year], per holding, highest first, in base currency. */
export function feesForYear(
  rows: HoldingSummary[],
  year: number,
  onlyTaxIncluded = false,
): { rows: FeeRow[]; volume: number; fees: number } {
  const out: FeeRow[] = [];
  for (const row of rows) {
    let trades = 0;
    let volume = 0;
    let fees = 0;
    for (const lot of row.holding.lots) {
      if (onlyTaxIncluded && !lot.includeInTaxes) continue;
      if (Number(lot.tradedOn.slice(0, 4)) !== year) continue;
      const fx = Number(lot.fxRateToBase);
      trades += 1;
      volume += Number(lot.quantity) * Number(lot.unitPrice) * fx;
      fees += Number(lot.fee ?? 0) * fx;
    }
    if (trades > 0) out.push({ symbol: row.holding.symbol, trades, volume, fees });
  }
  out.sort((a, b) => b.fees - a.fees || b.volume - a.volume);
  return {
    rows: out,
    volume: out.reduce((acc, r) => acc + r.volume, 0),
    fees: out.reduce((acc, r) => acc + r.fees, 0),
  };
}

/** Calendar years with at least one trade, newest first. */
export function tradeYears(rows: HoldingSummary[], onlyTaxIncluded = false): number[] {
  const years = new Set<number>();
  for (const row of rows) {
    for (const lot of row.holding.lots) {
      if (onlyTaxIncluded && !lot.includeInTaxes) continue;
      years.add(Number(lot.tradedOn.slice(0, 4)));
    }
  }
  return [...years].sort((a, b) => b - a);
}
