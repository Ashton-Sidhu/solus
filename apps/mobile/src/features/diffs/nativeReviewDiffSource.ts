import type { NativeReviewDiffSource } from "./nativeReviewDiffTypes";

const MAX_SOURCE_FILES = 4;

const MAX_CACHED_SOURCE_CHARACTERS = 8_000_000;

function waitForSource(
  promise: Promise<NativeReviewDiffSource | null>,
  signal?: AbortSignal,
): Promise<NativeReviewDiffSource | null> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      resolve(null);
    };
    signal.addEventListener("abort", abort, { once: true });
    void promise.then(
      (source) => {
        signal.removeEventListener("abort", abort);
        resolve(source);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

export function createNativeReviewDiffSourceLoader<FileId>(
  fetchSource: (fileId: FileId) => Promise<NativeReviewDiffSource>,
) {
  const cached = new Map<FileId, NativeReviewDiffSource>();
  let cachedCharacters = 0;
  const pending = new Map<
    FileId,
    {
      readonly promise: Promise<NativeReviewDiffSource | null>;
      readonly subscribers: Set<AbortSignal | undefined>;
    }
  >();
  let tail = Promise.resolve();

  return async (fileId: FileId, signal?: AbortSignal) => {
    if (signal?.aborted) {
      return null;
    }
    if (cached.has(fileId)) {
      const source = cached.get(fileId)!;
      cached.delete(fileId);
      cached.set(fileId, source);
      return source;
    }
    let request = pending.get(fileId);
    if (!request) {
      const subscribers = new Set<AbortSignal | undefined>();
      const promise = tail
        .then(async () => {
          if ([...subscribers].every((subscriber) => subscriber?.aborted)) {
            pending.delete(fileId);
            return null;
          }
          const contents = await fetchSource(fileId);
          const characters = contents.oldContents.length + contents.newContents.length;
          if (characters <= MAX_CACHED_SOURCE_CHARACTERS) {
            cached.set(fileId, contents);
            cachedCharacters += characters;
            while (
              cached.size > MAX_SOURCE_FILES ||
              cachedCharacters > MAX_CACHED_SOURCE_CHARACTERS
            ) {
              const oldest = cached.keys().next().value!;
              const source = cached.get(oldest)!;
              cachedCharacters -= source.oldContents.length + source.newContents.length;
              cached.delete(oldest);
            }
          }
          return contents;
        })
        .finally(() => {
          if (pending.get(fileId) === request) pending.delete(fileId);
        });
      tail = promise.then(
        () => {},
        () => {},
      );
      request = { promise, subscribers };
      pending.set(fileId, request);
    }
    request.subscribers.add(signal);
    try {
      return await waitForSource(request.promise, signal);
    } finally {
      request.subscribers.delete(signal);
    }
  };
}
