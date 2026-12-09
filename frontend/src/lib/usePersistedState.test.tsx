import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { restoreBoolean, restoreOneOf, restoreYearMonth, usePersistedState } from "./usePersistedState";

const household = vi.hoisted(() => ({ current: "h1" }));
vi.mock("@/auth/AuthContext", () => ({
  useActiveHousehold: () => ({ householdId: household.current, name: "Home", currency: "EUR", role: "owner" }),
}));

const restoreView = restoreOneOf(["list", "chart"]);

describe("usePersistedState", () => {
  it("starts at the initial value and comes back with the last choice after a remount", () => {
    household.current = "h1";
    const first = renderHook(() => usePersistedState("view", "list", restoreView));
    expect(first.result.current[0]).toBe("list");
    act(() => first.result.current[1]("chart"));
    first.unmount();

    const second = renderHook(() => usePersistedState("view", "list", restoreView));
    expect(second.result.current[0]).toBe("chart");
  });

  it("keeps session filters in sessionStorage and preferences in localStorage", () => {
    household.current = "h1";
    const { result } = renderHook(() => ({
      filter: usePersistedState("filter", "list", restoreView),
      pref: usePersistedState("pref", false, restoreBoolean, "local"),
    }));
    act(() => {
      result.current.filter[1]("chart");
      result.current.pref[1](true);
    });
    expect(sessionStorage.getItem("sl.h1.filter")).toBe('"chart"');
    expect(localStorage.getItem("sl.h1.pref")).toBe("true");
    expect(localStorage.getItem("sl.h1.filter")).toBeNull();
  });

  it("falls back to the initial value when what is stored no longer fits", () => {
    household.current = "h1";
    sessionStorage.setItem("sl.h1.view", '"table"');
    sessionStorage.setItem("sl.h1.month", "not json");
    const { result } = renderHook(() => ({
      view: usePersistedState("view", "list", restoreView),
      month: usePersistedState("month", { year: 2026, month: 1 }, restoreYearMonth),
    }));
    expect(result.current.view[0]).toBe("list");
    expect(result.current.month[0]).toEqual({ year: 2026, month: 1 });
  });

  it("does not carry one household's choice into another", () => {
    household.current = "h1";
    const { result, rerender } = renderHook(() => usePersistedState("view", "list", restoreView));
    act(() => result.current[1]("chart"));

    household.current = "h2";
    rerender();
    expect(result.current[0]).toBe("list");

    household.current = "h1";
    rerender();
    expect(result.current[0]).toBe("chart");
  });
});
