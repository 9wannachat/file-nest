import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => cleanup());

// jsdom lacks these.
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// Node 25+ ships its own `localStorage` global (undefined without --localstorage-file) that hides jsdom's.
if (!globalThis.localStorage) {
  class MemoryStorage {
    getItem(k: string) {
      return Object.hasOwn(this, k) ? (this as unknown as Record<string, string>)[k]! : null;
    }
    setItem(k: string, v: string) {
      Object.defineProperty(this, k, { value: String(v), enumerable: true, configurable: true, writable: true });
    }
    removeItem(k: string) {
      delete (this as unknown as Record<string, string>)[k];
    }
    clear() {
      for (const k of Object.keys(this)) this.removeItem(k);
    }
    get length() {
      return Object.keys(this).length;
    }
  }
  Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
}
