import { describe, expect, it } from "vitest";
import type { HoldingSummary, Lot } from "@/api/portfolio";
import { averagePrice, bucketTrades, monthTicks, sideAmount } from "./tradeMarkers";

function lot(id: string, type: Lot["type"], tradedOn: string, quantity: string, unitPrice: string, extra: Partial<Lot> = {}): Lot {
  return {
    id, type, tradedOn, quantity, unitPrice, currency: "EUR", fee: null, fxRateToBase: "1", note: null, includeInTaxes: true,
    amountBase: String(Number(quantity) * Number(unitPrice)),
    remainingQty: null, remainingCostBasis: null, realizedPnl: null, unrealizedPnl: null,
    ...extra,
  };
}

function row(lots: Lot[], netQuantity: string, currentValue: string | null): HoldingSummary {
  return {
    holding: { symbol: "BTC", lots, netQuantity } as HoldingSummary["holding"],
    currentValue,
  } as HoldingSummary;
}

describe("bucketTrades", () => {
  const dates = ["2026-01-01", "2026-01-08", "2026-01-15"];

  it("snaps trades to the first sample on or after their date and drops the out-of-range ones", () => {
    const buckets = bucketTrades(
      [row([
        lot("a", "BUY", "2025-12-31", "1", "100"),
        lot("b", "BUY", "2026-01-01", "1", "100"),
        lot("c", "BUY", "2026-01-03", "1", "50"),
        lot("d", "SELL", "2026-01-08", "1", "300", { realizedPnl: "200" }),
        lot("e", "BUY", "2026-01-16", "1", "100"),
      ], "2", "400")],
      dates,
    );
    expect([...buckets.keys()]).toEqual(["2026-01-01", "2026-01-08"]);
    expect(buckets.get("2026-01-08")!.map((t) => t.lotId)).toEqual(["c", "d"]);
    // Today 200/unit: the 50 buy is +300 %, the sell carries its realized P&L.
    const [buy, sell] = buckets.get("2026-01-08")!;
    expect(buy.returnPct).toBeCloseTo(300);
    expect(buy.currentPrice).toBeCloseTo(200);
    expect(buy.changeBase).toBeCloseTo(150);
    expect(sell.changeBase).toBeNull();
    expect(sell.returnPct).toBeNull();
    expect(sell.realizedPnl).toBe(200);
  });

  it("converts trade prices to base and leaves the return empty for a closed holding", () => {
    const buckets = bucketTrades(
      [row([lot("a", "BUY", "2026-01-01", "2", "10", { currency: "USD", fxRateToBase: "0.9" })], "0", "0")],
      dates,
    );
    const [t] = buckets.get("2026-01-01")!;
    expect(t.priceBase).toBeCloseTo(9);
    expect(t.returnPct).toBeNull();
    expect(t.currentPrice).toBeNull();
    expect(t.changeBase).toBeNull();
  });
});

describe("averagePrice / sideAmount", () => {
  it("weights by quantity per side", () => {
    const buckets = bucketTrades(
      [row([
        lot("a", "BUY", "2026-01-01", "1", "100"),
        lot("b", "BUY", "2026-01-01", "3", "200"),
        lot("c", "SELL", "2026-01-01", "1", "500"),
      ], "3", "600")],
      ["2026-01-01"],
    );
    const trades = buckets.get("2026-01-01")!;
    expect(averagePrice(trades, "BUY")).toBeCloseTo(175);
    expect(averagePrice(trades, "SELL")).toBeCloseTo(500);
    expect(sideAmount(trades, "BUY")).toBeCloseTo(700);
  });
});

describe("monthTicks", () => {
  it("keeps one tick per month, thinned to the cap", () => {
    expect(monthTicks(["2026-01-05", "2026-01-20", "2026-02-01", "2026-02-02", "2026-03-01"])).toEqual([
      "2026-01-05", "2026-02-01", "2026-03-01",
    ]);
    const daily = Array.from({ length: 24 }, (_, i) => `20${25 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`);
    expect(monthTicks(daily, 12)).toHaveLength(12);
  });
});
