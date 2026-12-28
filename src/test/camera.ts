// The camera the scanner tests point at a code: jsdom has none.

import { act } from "@testing-library/react";
import { vi } from "vitest";

/** A camera that answers with `frame` each time it is read, over a video
    of the given size, and the track the scanner has to stop. */
export function fakeCamera(
  frame: { data: Uint8ClampedArray; width: number; height: number } = {
    data: new Uint8ClampedArray(4),
    width: 1,
    height: 1,
  },
  { width, height } = { width: 320, height: 240 },
) {
  const track = { stop: vi.fn() };
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }),
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  });
  Object.defineProperty(HTMLMediaElement.prototype, "readyState", {
    configurable: true,
    get: () => 4,
  });
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
    configurable: true,
    get: () => width,
  });
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", {
    configurable: true,
    get: () => height,
  });
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
    drawImage: vi.fn(),
    getImageData: vi.fn().mockReturnValue(frame),
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  return track;
}

/** Drives requestAnimationFrame by hand, 200 ms apart so the decoder
    throttle lets every tick through. */
export function manualAnimationFrames() {
  const queue: FrameRequestCallback[] = [];
  let now = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    queue.push(callback);
    return queue.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  return async () => {
    // The camera promise registers the first frame request in a
    // microtask; give it a chance before ticking.
    if (queue.length === 0) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    const callback = queue.shift();
    now += 200;
    await act(async () => {
      callback?.(now);
      await Promise.resolve();
      await Promise.resolve();
    });
  };
}
