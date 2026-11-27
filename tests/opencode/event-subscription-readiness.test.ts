import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { globalEventMock, subscribeMock } = vi.hoisted(() => ({
  globalEventMock: vi.fn(),
  subscribeMock: vi.fn(),
}));

vi.mock("../../src/opencode/client.js", () => ({
  opencodeClient: {
    global: { event: globalEventMock },
    event: { subscribe: subscribeMock },
  },
}));

import {
  stopEventListening,
  subscribeToEvents,
  waitForEventSubscriptionReady,
} from "../../src/opencode/events.js";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      if (!resolvePromise) throw new Error("Deferred promise was not initialized");
      resolvePromise(value);
    },
  };
}

function neverEndingStream(): AsyncGenerator<never, void, unknown> {
  return (async function* () {
    await new Promise<never>(() => undefined);
  })();
}

describe("event subscription readiness", () => {
  beforeEach(() => {
    globalEventMock.mockReset();
    subscribeMock.mockReset();
    globalEventMock.mockRejectedValue(new Error("global unavailable"));
  });

  afterEach(() => {
    stopEventListening();
    vi.useRealTimers();
  });

  it("waits until a stream is acquired and normalizes Windows directories", async () => {
    const result = deferred<{ stream: AsyncGenerator<never, void, unknown> }>();
    globalEventMock.mockReturnValue(result.promise);

    const listener = subscribeToEvents("D:\\repo", vi.fn());
    const ready = waitForEventSubscriptionReady("d:/repo/");
    let settled = false;
    void ready.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);

    result.resolve({ stream: neverEndingStream() });
    await ready;
    expect(settled).toBe(true);

    stopEventListening();
    await listener;
  });

  it("rejects pending readiness when listening stops", async () => {
    const result = deferred<{ stream: AsyncGenerator<never, void, unknown> }>();
    globalEventMock.mockReturnValue(result.promise);

    const listener = subscribeToEvents("D:/repo", vi.fn());
    const ready = waitForEventSubscriptionReady("D:/repo");
    stopEventListening();

    await expect(ready).rejects.toThrow("stopped");
    result.resolve({ stream: neverEndingStream() });
    await listener;
  });

  it("replaces readiness after an established stream disconnects", async () => {
    const end = deferred<void>();
    const second = deferred<{ stream: AsyncGenerator<never, void, unknown> }>();
    globalEventMock.mockResolvedValueOnce({
      stream: (async function* () { await end.promise; })(),
    });
    subscribeMock.mockReturnValueOnce(second.promise);

    const listener = subscribeToEvents("D:/repo", vi.fn());
    await waitForEventSubscriptionReady("D:/repo");
    end.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    const renewed = waitForEventSubscriptionReady("D:/repo");
    second.resolve({ stream: neverEndingStream() });
    await renewed;

    stopEventListening();
    await listener;
  });
});
