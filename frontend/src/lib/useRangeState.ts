import { defaultRange, type RangePreset, type RangeValue } from "@/lib/range";
import { usePersistedState } from "@/lib/usePersistedState";

const PRESETS: readonly RangePreset[] = ["3m", "6m", "ytd", "1y", "2y", "all", "custom"];

/** Narrow a parsed stored value to a RangeValue, so a stale or hand-edited entry can't break a view. */
export function restoreRange(stored: unknown): RangeValue | null {
  if (typeof stored !== "object" || stored === null) return null;
  const { preset, from, to } = stored as Record<string, unknown>;
  if (typeof preset !== "string" || !PRESETS.includes(preset as RangePreset)) return null;
  if (typeof from !== "string" || typeof to !== "string") return null;
  return { preset: preset as RangePreset, from, to };
}

/** Range state that survives tab navigation for the rest of the browser session, keyed per view.
 *  Session-scoped on purpose: a range is a reading position, not a saved preference. */
export function useRangeState(
  key: string,
  initialPreset: RangePreset = "1y",
): [RangeValue, (next: RangeValue) => void] {
  return usePersistedState(`range.${key}`, () => defaultRange(initialPreset), restoreRange);
}
