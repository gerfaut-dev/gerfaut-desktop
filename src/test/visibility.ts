import { act } from "@testing-library/react";

/** The window as the system reports it, told the way a browser tells. */
export function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
