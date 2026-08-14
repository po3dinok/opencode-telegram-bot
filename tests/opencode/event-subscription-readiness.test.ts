import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { globalEventMock, subscribeMock } = vi.hoisted(() => {
  return {
    globalEventMock: vi.fn(),
    subscribeMock: vi.fn(),
  };
});

vi.mock("../../src/opencode/client.js", () => ({
  opencodeClient: {
    global: {
      event: globalEventMock,
    },
    event: {
      subscribe: subscribeMock,
    },
  },
}));

import {
  stopEventListening,
  subscribeToEvents,
  waitForEventSubscriptionReady,
} from "../../src/opencode/events.js";

type Deferred<T> = {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  return {
    promise,
    resolve: (value) => {
      if (!resolvePromise) {
        throw new Error("Deferred promise was not initialized");
      }

      resolvePromise(value);
    },
    reject: (reason) => {
      if (!rejectPromise) {
        throw new Error("Deferred promise was not initialized");
      }

      rejectPromise(reason);
    },
  };
}

function createNeverEndingStream(): AsyncGenerator<never, void, unknown> {
  return (async function* () {
    await new Promise<never>(() => undefined);
  })();
}

function createStreamEndingWhen(readyToEnd: Promise<void>): AsyncGenerator<never, void, unknown> {
  return (async function* () {
    await readyToEnd;
  })();
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("event subscription readiness", () => {
  beforeEach(() => {
    globalEventMock.mockReset();
    subscribeMock.mockReset();
  });

  afterEach(() => {
    stopEventListening();
    vi.useRealTimers();
  });

  it("resolves all same-generation waiters only after a stream is acquired", async () => {
    const stream = createNeverEndingStream();
    const subscriptionResult = createDeferred<{ readonly stream: typeof stream }>();
    globalEventMock.mockReturnValue(subscriptionResult.promise);

    const listener = subscribeToEvents("D:\\repo", vi.fn());
    const firstWaiter = waitForEventSubscriptionReady("d:/repo/");
    const secondWaiter = waitForEventSubscriptionReady("D:/repo");

    await flushMicrotasks();
    subscriptionResult.resolve({ stream });
    await Promise.all([firstWaiter, secondWaiter]);

    stopEventListening();
    await listener;
  });

  it("keeps the first generation pending through transient pre-connect retries", async () => {
    vi.useFakeTimers();
    globalEventMock
      .mockRejectedValueOnce(new Error("global stream unavailable"))
      .mockResolvedValueOnce({ stream: createNeverEndingStream() });
    subscribeMock.mockRejectedValueOnce(new Error("project stream unavailable"));

    const listener = subscribeToEvents("D:/repo", vi.fn());
    const ready = waitForEventSubscriptionReady("D:/repo");
    let settled = false;
    void ready.then(() => {
      settled = true;
    });

    await flushMicrotasks();
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1_000);
    await ready;

    stopEventListening();
    await listener;
  });

  it("creates a new pending generation after an established stream disconnects", async () => {
    const endFirstStream = createDeferred<void>();
    const secondSubscription = createDeferred<{
      readonly stream: AsyncGenerator<never, void, unknown>;
    }>();
    globalEventMock.mockResolvedValueOnce({ stream: createStreamEndingWhen(endFirstStream.promise) });
    subscribeMock.mockReturnValueOnce(secondSubscription.promise);

    const listener = subscribeToEvents("D:/repo", vi.fn());
    await waitForEventSubscriptionReady("D:/repo");

    endFirstStream.resolve();
    await flushMicrotasks();
    const renewedReady = waitForEventSubscriptionReady("D:/repo");
    let settled = false;
    void renewedReady.then(() => {
      settled = true;
    });

    await flushMicrotasks();
    expect(settled).toBe(false);

    secondSubscription.resolve({ stream: createNeverEndingStream() });
    await renewedReady;

    stopEventListening();
    await listener;
  });

  it("rejects pending waiters when a subscription has no stream", async () => {
    globalEventMock.mockRejectedValueOnce(new Error("global stream unavailable"));
    subscribeMock.mockResolvedValueOnce({ stream: null });

    const listener = subscribeToEvents("D:/repo", vi.fn());
    const ready = waitForEventSubscriptionReady("D:/repo");

    await expect(ready).rejects.toThrow("No stream returned from event subscription");
    await expect(listener).rejects.toThrow("No stream returned from event subscription");
  });

  it("rejects the replaced directory generation", async () => {
    const firstSubscription = createDeferred<{
      readonly stream: AsyncGenerator<never, void, unknown>;
    }>();
    globalEventMock
      .mockReturnValueOnce(firstSubscription.promise)
      .mockResolvedValueOnce({ stream: createNeverEndingStream() });

    const firstListener = subscribeToEvents("D:/repo-a", vi.fn());
    const firstReady = waitForEventSubscriptionReady("D:/repo-a");
    const firstRejection = expect(firstReady).rejects.toThrow("replaced");

    const secondListener = subscribeToEvents("D:/repo-b", vi.fn());
    await firstRejection;
    await waitForEventSubscriptionReady("D:/repo-b");

    firstSubscription.resolve({ stream: createNeverEndingStream() });
    stopEventListening();
    await Promise.all([firstListener, secondListener]);
  });

  it("rejects pending waiters when listening stops", async () => {
    const subscriptionResult = createDeferred<{
      readonly stream: AsyncGenerator<never, void, unknown>;
    }>();
    globalEventMock.mockReturnValue(subscriptionResult.promise);

    const listener = subscribeToEvents("D:/repo", vi.fn());
    const ready = waitForEventSubscriptionReady("D:/repo");

    stopEventListening();
    await expect(ready).rejects.toThrow("stopped");

    subscriptionResult.resolve({ stream: createNeverEndingStream() });
    await listener;
  });
});
