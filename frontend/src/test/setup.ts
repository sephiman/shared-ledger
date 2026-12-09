import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";

// No Web Storage in this jsdom either, which is why ThemeProvider and usePersistedState guard every access.
// Stubbing it lets tests assert on what is persisted instead of only on the silent fallback.
function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
}
for (const name of ["localStorage", "sessionStorage"] as const) {
  if (!window[name]) Object.defineProperty(window, name, { configurable: true, value: memoryStorage() });
}
// Remembered filters would otherwise leak from one test into the next.
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

// jsdom ships no matchMedia, and ThemeProvider asks for the OS preference on mount.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
