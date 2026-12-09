import type { MovementStatus } from "@/api/banks";
import { restoreOneOf } from "@/lib/usePersistedState";

export type GroupBy = "none" | "connection" | "category";
export type CategorisationState = "all" | "uncategorized" | "categorized" | "suggested_by_rule" | "suggested_by_ai";

/** The full set of pending-inbox filters, so the Clear-filters action has a single source of truth. */
export interface PendingFilterState {
  status: MovementStatus;
  connectionId: string;
  search: string;
  groupBy: GroupBy;
  categorisationState: CategorisationState;
  duplicatesOnly: boolean;
}

export const PENDING_FILTER_DEFAULTS: PendingFilterState = {
  status: "pending",
  connectionId: "",
  search: "",
  groupBy: "none",
  categorisationState: "all",
  duplicatesOnly: false,
};

export const restoreMovementStatus = restoreOneOf<MovementStatus>(["pending", "confirmed", "rejected"]);
export const restoreGroupBy = restoreOneOf<GroupBy>(["none", "connection", "category"]);
export const restoreCategorisationState = restoreOneOf<CategorisationState>([
  "all", "uncategorized", "categorized", "suggested_by_rule", "suggested_by_ai",
]);

/** True when any filter differs from its default — drives showing the "Clear filters" action. */
export function hasActivePendingFilters(s: PendingFilterState): boolean {
  return (
    s.status !== PENDING_FILTER_DEFAULTS.status ||
    s.connectionId !== PENDING_FILTER_DEFAULTS.connectionId ||
    s.search.trim() !== "" ||
    s.groupBy !== PENDING_FILTER_DEFAULTS.groupBy ||
    s.categorisationState !== PENDING_FILTER_DEFAULTS.categorisationState ||
    s.duplicatesOnly
  );
}
