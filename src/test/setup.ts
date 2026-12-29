import "@testing-library/jest-dom/vitest";
// Importing it is also what unmounts every render after its test.
import { configure } from "@testing-library/react";
import { vi } from "vitest";

// How long findBy and waitFor look for what is on its way. One second,
// the default, is a guess about the machine, not about the app.
configure({ asyncUtilTimeout: 15_000 });

// jsdom lacks a few browser APIs the app touches.
if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  }));
}
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? vi.fn();

// Radix Select captures the pointer on its trigger and items, which
// jsdom does not implement: without these the list never opens.
Element.prototype.hasPointerCapture = Element.prototype.hasPointerCapture ?? (() => false);
Element.prototype.setPointerCapture = Element.prototype.setPointerCapture ?? (() => {});
Element.prototype.releasePointerCapture = Element.prototype.releasePointerCapture ?? (() => {});

// jsdom has no ResizeObserver; the chart measures its container with
// it. Report a plausible width once so the SVG actually renders.
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    private readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    observe() {
      this.callback(
        [{ contentRect: { width: 640, height: 156 } } as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
