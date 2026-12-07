import type { VideoThumbnail } from "expo-video";

import type { AttachmentPreviewFile } from "./attachmentDownload";

const thumbnails = new Map<string, VideoThumbnail>();
const inFlight = new Map<string, Promise<VideoThumbnail | null>>();
const MAX_CACHED_THUMBNAILS = 64;
const MAX_CONCURRENT_EXTRACTIONS = 2;
let activeExtractions = 0;
const waiters: Array<() => void> = [];

function storeThumbnail(key: string, thumbnail: VideoThumbnail) {
  thumbnails.delete(key);
  thumbnails.set(key, thumbnail);
  if (thumbnails.size > MAX_CACHED_THUMBNAILS) {
    thumbnails.delete(thumbnails.keys().next().value!);
  }
}

export function cachedVideoThumbnail(key: string): VideoThumbnail | null {
  return thumbnails.get(key) ?? null;
}

export function aliasVideoThumbnail(fromKey: string, toKey: string): void {
  if (fromKey === toKey || thumbnails.has(toKey)) return;
  const cached = thumbnails.get(fromKey);
  if (cached) {
    storeThumbnail(toKey, cached);
    return;
  }
  const active = inFlight.get(fromKey);
  if (active) {
    void active.then((thumbnail) => {
      if (thumbnail && !thumbnails.has(toKey)) storeThumbnail(toKey, thumbnail);
    });
  }
}

function acquireSlot(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (activeExtractions < MAX_CONCURRENT_EXTRACTIONS) {
    activeExtractions += 1;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      const index = waiters.indexOf(wake);
      if (index !== -1) waiters.splice(index, 1);
      resolve(false);
    };
    const wake = () => {
      signal.removeEventListener("abort", onAbort);
      if (signal.aborted) {
        releaseSlot();
        resolve(false);
        return;
      }
      resolve(true);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    waiters.push(wake);
  });
}

function releaseSlot() {
  const next = waiters.shift();
  if (next) next();
  else activeExtractions = Math.max(0, activeExtractions - 1);
}

async function extractFrame(uri: string) {
  const { createVideoPlayer } = await import("expo-video");
  const player = createVideoPlayer(null);
  let disposed = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let attachedSubscription: { remove(): void } | undefined;
  try {
    player.bufferOptions = { preferredForwardBufferDuration: 1 };
    const timedOut = new Promise<null>((resolve) => {
      timeout = setTimeout(() => resolve(null), 15_000);
    });
    const attached = new Promise<void>((resolve) => {
      attachedSubscription = player.addListener("sourceChange", ({ source }) => {
        if (source) resolve();
      });
    });
    const frame = (async () => {
      await player.replaceAsync({ uri, contentType: "progressive" });
      await attached;
      if (disposed) return null;
      const [thumbnail] = await player.generateThumbnailsAsync([0], {
        maxWidth: 480,
        maxHeight: 480,
      });
      return thumbnail ?? null;
    })();
    return await Promise.race([frame, timedOut]);
  } finally {
    disposed = true;
    clearTimeout(timeout);
    attachedSubscription?.remove();
    player.release();
  }
}

export function loadVideoThumbnail(
  key: string,
  resolveSource: (
    signal: AbortSignal,
  ) => Promise<Pick<AttachmentPreviewFile, "uri" | "dispose"> | null>,
  signal: AbortSignal,
): Promise<VideoThumbnail | null> {
  if (signal.aborted) return Promise.resolve(null);
  const cached = cachedVideoThumbnail(key);
  if (cached) return Promise.resolve(cached);
  const existing = inFlight.get(key);
  if (existing) {
    return existing.then((thumbnail) => (signal.aborted ? null : thumbnail));
  }
  const load = (async () => {
    const acquired = await acquireSlot(signal);
    if (!acquired) return null;
    try {
      if (signal.aborted) return null;
      const alreadyCached = cachedVideoThumbnail(key);
      if (alreadyCached) return alreadyCached;
      const source = await resolveSource(signal);
      if (!source) return null;
      try {
        if (signal.aborted) return null;
        const thumbnail = await extractFrame(source.uri);
        if (!thumbnail) return null;
        storeThumbnail(key, thumbnail);
        return thumbnail;
      } finally {
        source.dispose();
      }
    } catch {
      return null;
    } finally {
      releaseSlot();
    }
  })();
  inFlight.set(key, load);
  void load.finally(() => {
    if (inFlight.get(key) === load) inFlight.delete(key);
  });
  return load;
}
