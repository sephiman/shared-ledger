import { describe, expect, it } from "vitest";
import type { HoldingSummary, Lot } from "@/api/portfolio";
import { drawdowns, feesForYear, monthlyFlows, tradeYears } from "./performanceStats";

describe("drawdowns", () => {
  it("measures depth below the running peak, the worst one and the longest stretch", () => {
    const stats = drawdowns([
      { date: "2026-01-01", twr: 0 },
      { date: "2026-01-11", twr: 10 }, // peak 1.10
      { date: "2026-01-21", twr: -1 }, // 0.99 / 1.10 − 1 = −10 %
      { date: "2026-01-31", twr: 12 }, // recovered after 20 days
      { date: "2026-02-10", twr: 0.8 }, // 1.008 / 1.12 − 1 = −10 %… then still under at the end
      { date: "2026-03-12", twr: 6.4 }, // 1.064 / 1.12 − 1 = −5 %
    ]);
    expect(stats.points.map((p) => Math.round(p.drawdown * 10) / 10)).toEqual([0, 0, -10, 0, -10, -5]);
    expect(stats.max).toBeCloseTo(-10);
    expect(stats.maxDate).toBe("2026-01-21");
    expect(stats.current).toBeCloseTo(-5);
    // Open since the Jan 31 peak: 40 days, longer than the recovered 20.
    expect(stats.longestDays).toBe(40);
    expect(stats.longestRecovered).toBe(false);
  });

  it("is flat for a curve that only rises", () => {
    const stats = drawdowns([{ date: "2026-01-01", twr: 0 }, { date: "2026-01-02", twr: 5 }]);
    expect(stats.max).toBe(0);
    expect(stats.longestDays).toBe(0);
  });
});

function lot(type: Lot["type"], tradedOn: string, quantity: string, unitPrice: string, extra: Partial<Lot> = {}): Lot {
  return {
    id: `${type}-${tradedOn}`, type, tradedOn, quantity, unitPrice, currency: "EUR", fee: null, fxRateToBase: "1", note: null, includeInTaxes: true,
    amountBase: String(Number(quantity) * Number(unitPrice)),
    remainingQty: null, remainingCostBasis: null, realizedPnl: null, unrealizedPnl: null,
    ...extra,
  };
}
const row = (symbol: string, assetClass: string, lots: Lot[]) =>
  ({ holding: { symbol, assetClass, lots } }) as unknown as HoldingSummary;

describe("monthlyFlows", () => {
  it("fills every month of the span and nets buys against sales per class", () => {
    const flows = monthlyFlows(
      [
        row("BTC", "crypto", [lot("BUY", "2026-01-05", "1", "100"), lot("SELL", "2026-03-10", "1", "150")]),
        row("WEBN", "etf", [lot("BUY", "2026-01-20", "10", "20"), lot("BUY", "2025-12-31", "1", "1")]),
      ],
      "2026-01-01",
      "2026-03-31",
    );
    expect(flows.map((f) => f.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(flows[0]).toMatchObject({ buys: 300, sells: 0, byClass: { crypto: 100, etf: 200 } });
    expect(flows[1].buys).toBe(0);
    expect(flows[2]).toMatchObject({ buys: 0, sells: 150, byClass: { crypto: -150 } });
  });
});

describe("feesForYear / tradeYears", () => {
  it("sums fees and gross volume per holding in base currency", () => {
    const rows = [
      row("BTC", "crypto", [lot("BUY", "2026-01-05", "1", "100", { fee: "2" }), lot("SELL", "2025-03-10", "1", "150", { fee: "9" })]),
      row("VWCE", "etf", [lot("BUY", "2026-02-01", "2", "50", { currency: "USD", fxRateToBase: "0.5", fee: "4" })]),
    ];
    const fees = feesForYear(rows, 2026);
    expect(fees.rows.map((r) => r.symbol)).toEqual(["BTC", "VWCE"]);
    expect(fees.fees).toBeCloseTo(4);
    expect(fees.volume).toBeCloseTo(150);
    expect(tradeYears(rows)).toEqual([2026, 2025]);
  });

  it("drops lots excluded from taxes when onlyTaxIncluded is true", () => {
    const rows = [
      row("BTC", "crypto", [
        lot("BUY", "2026-01-05", "1", "100", { fee: "2", includeInTaxes: false }),
        lot("SELL", "2024-03-10", "1", "150", { fee: "9", includeInTaxes: false }),
      ]),
      row("VWCE", "etf", [lot("BUY", "2026-02-01", "2", "50", { fee: "1", includeInTaxes: true })]),
    ];
    const fees = feesForYear(rows, 2026, true);
    expect(fees.rows.map((r) => r.symbol)).toEqual(["VWCE"]);
    expect(fees.fees).toBeCloseTo(1);
    expect(tradeYears(rows, true)).toEqual([2026]);
  });
});
