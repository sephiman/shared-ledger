import { describe, expect, it } from "vitest";
import type { HoldingSummary } from "@/api/portfolio";
import { allocationBars, pnlContributions, returnColor, treemapGroups } from "./allocationCharts";

describe("allocationBars", () => {
  it("sorts by value and folds sub-1 % items into one bucket", () => {
    const bars = allocationBars(
      [
        { name: "A", value: 8 },
        { name: "B", value: 972 },
        { name: "C", value: 5 },
        { name: "D", value: 15 },
        { name: "Z", value: 0 },
      ],
      "Others",
    );
    expect(bars.map((b) => b.name)).toEqual(["B", "D", "Others"]);
    expect(bars[2].value).toBe(13);
    expect(bars[2].members).toEqual(["A", "C"]);
    expect(bars[0].share).toBeCloseTo(97.2);
  });

  it("keeps a lone small item under its own name", () => {
    expect(allocationBars([{ name: "A", value: 995 }, { name: "B", value: 5 }], "Others").map((b) => b.name))
      .toEqual(["A", "B"]);
  });

  it("is empty when nothing has value", () => {
    expect(allocationBars([{ name: "A", value: 0 }], "Others")).toEqual([]);
  });
});

describe("pnlContributions", () => {
  const row = (symbol: string, realizedPnl: string, unrealizedPnl: string | null) =>
    ({ holding: { symbol }, realizedPnl, unrealizedPnl }) as HoldingSummary;

  it("sums realized and unrealized, best first, dropping empty rows", () => {
    const out = pnlContributions([
      row("SUI", "0", "-46000"),
      row("BTC", "17500", "-4600"),
      row("FLAT", "0.2", "0"),
      row("OLD", "-700", null),
    ]);
    expect(out.map((c) => c.symbol)).toEqual(["BTC", "OLD", "SUI"]);
    expect(out[0].total).toBe(12900);
    expect(out[1].unrealized).toBe(0);
  });
});

describe("returnColor", () => {
  it("is neutral at zero and saturates at the cap", () => {
    expect(returnColor(0)).toBe("rgb(71,85,105)");
    expect(returnColor(-80)).toBe("rgb(239,68,68)");
    expect(returnColor(50)).toBe("rgb(34,197,94)");
    expect(returnColor(null)).toBe("rgb(71,85,105)");
  });
});

describe("treemapGroups", () => {
  const row = (symbol: string, assetClass: string, currentValue: string | null, unrealizedPnl = "0") =>
    ({
      holding: { symbol, assetClass },
      currentValue,
      unrealizedPnl,
      unrealizedPnlPct: currentValue ? String(Number(unrealizedPnl) / (Number(currentValue) - Number(unrealizedPnl))) : null,
    }) as unknown as HoldingSummary;

  it("groups by class, biggest class first, folding sub-1 % holdings per class", () => {
    const groups = treemapGroups(
      [
        row("WEBN", "etf", "900"),
        row("BTC", "crypto", "80", "30"),
        row("ADA", "crypto", "5", "-5"),
        row("XRP", "crypto", "5", "-1"),
        row("IBCI", "etf", "10"),
        row("DEAD", "crypto", null),
      ],
      "Others",
    );
    expect(groups.map((g) => g.assetClass)).toEqual(["etf", "crypto"]);
    // IBCI is exactly 1 %: kept. ADA and XRP fold together.
    expect(groups[0].tiles.map((t) => t.name)).toEqual(["WEBN", "IBCI"]);
    const others = groups[1].tiles[1];
    expect(others.name).toBe("Others");
    expect(others.members).toEqual(["ADA", "XRP"]);
    expect(others.value).toBe(10);
    // −6 unrealized over a joint cost of 16.
    expect(others.unrealizedPct).toBeCloseTo(-37.5);
  });
});
