import { describe, expect, it } from "vitest";
import { restoreRange } from "./useRangeState";

describe("restoreRange", () => {
  it("restores a well-formed stored range", () => {
    expect(restoreRange({ preset: "custom", from: "2025-03-01", to: "2026-02-28" })).toEqual({
      preset: "custom",
      from: "2025-03-01",
      to: "2026-02-28",
    });
  });

  it("rejects anything it cannot trust, so a stale entry falls back to the default", () => {
    expect(restoreRange(null)).toBeNull();
    expect(restoreRange("1y")).toBeNull();
    expect(restoreRange({ preset: "18m", from: "", to: "" })).toBeNull();
    expect(restoreRange({ preset: "1y", from: null, to: "" })).toBeNull();
    expect(restoreRange({ from: "", to: "" })).toBeNull();
  });
});
