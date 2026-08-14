export class EventSubscriptionReadinessError extends Error {
  readonly name = "EventSubscriptionReadinessError";
}

type ReadinessGeneration = {
  readonly directory: string;
  readonly listenerGeneration: number;
  readonly promise: Promise<void>;
  settled: boolean;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
};

let activeReadiness: ReadinessGeneration | null = null;

export function normalizeEventSubscriptionDirectory(directory: string): string {
  const normalized = directory.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-z]:/i.test(normalized) ? normalized.toLowerCase() : normalized;
}

function createReadinessGeneration(directory: string, listenerGeneration: number): ReadinessGeneration {
  let resolvePromise: (() => void) | undefined;
  let rejectPromise: ((error: Error) => void) | undefined;
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  void promise.catch(() => undefined);

  const generation: ReadinessGeneration = {
    directory,
    listenerGeneration,
    promise,
    settled: false,
    resolve: () => {
      if (generation.settled) {
        return;
      }

      if (!resolvePromise) {
        throw new Error("Event subscription readiness was not initialized");
      }

      generation.settled = true;
      resolvePromise();
    },
    reject: (error) => {
      if (generation.settled) {
        return;
      }

      if (!rejectPromise) {
        throw new Error("Event subscription readiness was not initialized");
      }

      generation.settled = true;
      rejectPromise(error);
    },
  };

  return generation;
}

export function beginEventSubscriptionReadiness(directory: string, listenerGeneration: number): void {
  const normalizedDirectory = normalizeEventSubscriptionDirectory(directory);
  activeReadiness?.reject(
    new EventSubscriptionReadinessError("Event subscription readiness was replaced"),
  );
  activeReadiness = createReadinessGeneration(normalizedDirectory, listenerGeneration);
}

export function resolveEventSubscriptionReadiness(directory: string, listenerGeneration: number): void {
  const normalizedDirectory = normalizeEventSubscriptionDirectory(directory);
  const readiness = activeReadiness;
  if (
    readiness?.directory === normalizedDirectory &&
    readiness.listenerGeneration === listenerGeneration
  ) {
    readiness.resolve();
  }
}

export function renewEventSubscriptionReadiness(directory: string, listenerGeneration: number): void {
  const normalizedDirectory = normalizeEventSubscriptionDirectory(directory);
  const readiness = activeReadiness;
  if (
    readiness?.directory === normalizedDirectory &&
    readiness.listenerGeneration === listenerGeneration
  ) {
    activeReadiness = createReadinessGeneration(normalizedDirectory, listenerGeneration);
  }
}

export function rejectEventSubscriptionReadiness(
  directory: string,
  listenerGeneration: number,
  error: Error,
): void {
  const normalizedDirectory = normalizeEventSubscriptionDirectory(directory);
  const readiness = activeReadiness;
  if (
    readiness?.directory === normalizedDirectory &&
    readiness.listenerGeneration === listenerGeneration
  ) {
    readiness.reject(error);
  }
}

export function rejectActiveEventSubscriptionReadiness(error: Error): void {
  activeReadiness?.reject(error);
}

export function waitForEventSubscriptionReady(directory: string): Promise<void> {
  const normalizedDirectory = normalizeEventSubscriptionDirectory(directory);
  if (activeReadiness?.directory === normalizedDirectory) {
    return activeReadiness.promise;
  }

  return Promise.reject(
    new EventSubscriptionReadinessError(
      `No active event subscription readiness for ${normalizedDirectory}`,
    ),
  );
}
