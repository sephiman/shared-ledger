import { useCallback, useState, type SetStateAction } from "react";
import { useActiveHousehold } from "@/auth/AuthContext";

/** "session": a reading position (range, period, filter) that survives navigation until the browser closes.
 *  "local": a view preference (toggles, sort) kept for good in this browser. */
export type PersistScope = "session" | "local";

/** Narrows a parsed stored value back to T, or null when it can't be trusted (stale shape, hand-edited).
 *  A stored null also falls back to the initial value, so nullable state should start at null. */
export type Restore<T> = (stored: unknown) => T | null;

export const restoreBoolean: Restore<boolean> = (v) => (typeof v === "boolean" ? v : null);
export const restoreString: Restore<string> = (v) => (typeof v === "string" ? v : null);
export const restoreInteger: Restore<number> = (v) => (Number.isInteger(v) ? (v as number) : null);
export const restoreStringArray: Restore<string[]> = (v) =>
  Array.isArray(v) && v.every((s) => typeof s === "string") ? (v as string[]) : null;
export const restoreIntegerArray: Restore<number[]> = (v) =>
  Array.isArray(v) && v.every((n) => Number.isInteger(n)) ? (v as number[]) : null;

export const restoreYearMonth: Restore<{ year: number; month: number }> = (v) => {
  if (typeof v !== "object" || v === null) return null;
  const { year, month } = v as Record<string, unknown>;
  return Number.isInteger(year) && Number.isInteger(month) && (month as number) >= 1 && (month as number) <= 12
    ? { year: year as number, month: month as number }
    : null;
};

export function restoreOneOf<T extends string>(allowed: readonly T[]): Restore<T> {
  return (v) => (typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null);
}

function storage(scope: PersistScope): Storage {
  return scope === "local" ? localStorage : sessionStorage;
}

export function persistedKey(householdId: string, key: string): string {
  return `sl.${householdId}.${key}`;
}

function read<T>(scope: PersistScope, fullKey: string, restore: Restore<T>): T | null {
  try {
    const raw = storage(scope).getItem(fullKey);
    return raw == null ? null : restore(JSON.parse(raw));
  } catch {
    return null;
  }
}

function write(scope: PersistScope, fullKey: string, value: unknown): void {
  try {
    storage(scope).setItem(fullKey, JSON.stringify(value));
  } catch {
    // Private mode or a full quota must never break the view; it just won't remember.
  }
}

/** useState that remembers its value per household under [key]; [restore] guards what is read back. */
export function usePersistedState<T>(
  key: string,
  initial: T | (() => T),
  restore: Restore<T>,
  scope: PersistScope = "session",
): [T, (next: SetStateAction<T>) => void] {
  const { householdId } = useActiveHousehold();
  const fullKey = persistedKey(householdId, key);
  const load = (): T => {
    const stored = read(scope, fullKey, restore);
    if (stored !== null) return stored;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  };

  const [state, setState] = useState(() => ({ key: fullKey, value: load() }));
  // Switching household swaps the key: reload instead of carrying one household's choice into another.
  if (state.key !== fullKey) setState({ key: fullKey, value: load() });

  const update = useCallback(
    (next: SetStateAction<T>) =>
      setState((prev) => {
        const value = typeof next === "function" ? (next as (p: T) => T)(prev.value) : next;
        write(scope, prev.key, value);
        return { key: prev.key, value };
      }),
    [scope],
  );

  return [state.value, update];
}
