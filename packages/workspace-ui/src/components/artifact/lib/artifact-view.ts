import { z } from "zod";

export const artifactHeightMessageSchema = z.object({
  type: z.literal("solus-artifact-height"),
  h: z.number(),
});

const REPORTED_HEIGHTS_KEY = "solus.artifact-heights";
const REPORTED_HEIGHT_LIMIT = 256;
const REPORTED_WIDTH_LIMIT = 4;
type ReportedSize = [width: number, height: number];
const reportedHeightsSchema = z.array(z.tuple([
  z.string(),
  z.union([z.array(z.tuple([z.number(), z.number()])).min(1), z.number().transform((height): ReportedSize[] => [[0, height]])]),
]));
let reportedHeights: Map<string, ReportedSize[]> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function storedHeights(): Map<string, ReportedSize[]> {
  if (reportedHeights) return reportedHeights;
  reportedHeights = new Map();
  try {
    const stored = reportedHeightsSchema.safeParse(JSON.parse(globalThis.localStorage?.getItem(REPORTED_HEIGHTS_KEY) ?? "[]"));
    if (stored.success) reportedHeights = new Map(stored.data);
  } catch {
  }
  return reportedHeights;
}

function saveHeightsSoon(): void {
  if (saveTimer !== undefined) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      globalThis.localStorage?.setItem(REPORTED_HEIGHTS_KEY, JSON.stringify([...storedHeights()]));
    } catch {
    }
  }, 1000);
}

export function renderKeyOf(text: string): string {
  const known = hashedKeys.get(text);
  if (known !== undefined) return known;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const key = `${(hash >>> 0).toString(36)}:${text.length.toString(36)}`;
  hashedKeys.set(text, key);
  if (hashedKeys.size > HASHED_KEY_LIMIT) hashedKeys.delete(hashedKeys.keys().next().value!);
  return key;
}

const HASHED_KEY_LIMIT = 64;
const hashedKeys = new Map<string, string>();

export function lastReportedHeights(html: string): StoredFrameSizes["heights"] | undefined {
  return storedHeights().get(renderKeyOf(html));
}

export function rememberReportedHeight(html: string, width: number, height: number): void {
  const heights = storedHeights();
  const key = renderKeyOf(html);
  const sizes = (heights.get(key) ?? []).filter((size) => size[0] > 0);
  const sameWidth = sizes.findIndex((size) => Math.abs(size[0] - width) <= SAME_FRAME_WIDTH_PX);
  const isUnchanged = sameWidth >= 0 && sizes[sameWidth][1] === height;
  if (sameWidth >= 0) sizes.splice(sameWidth, 1);
  sizes.push([Math.round(width), height]);
  if (sizes.length > REPORTED_WIDTH_LIMIT) sizes.shift();
  heights.delete(key);
  heights.set(key, sizes);
  if (heights.size > REPORTED_HEIGHT_LIMIT) {
    heights.delete(heights.keys().next().value!);
  }
  if (!isUnchanged) saveHeightsSoon();
}

export { needsSandbox } from "@solus/document-model/fences";

export function expandScale(
  nativeWidth: number,
  contentHeight: number,
  avail: { w: number; h: number },
): number {
  if (nativeWidth <= 0 || contentHeight <= 0 || avail.w <= 0) return 1;
  return Math.min(avail.w / nativeWidth, avail.h / contentHeight) * 0.92;
}

const framesWithoutHeight = new Set<Element>();

export function holdFrameHeight(frame: Element): () => void {
  framesWithoutHeight.add(frame);
  return () => framesWithoutHeight.delete(frame);
}

export function hasFrameWithoutHeightIn(scroll: Element): boolean {
  if (framesWithoutHeight.size === 0) return false;
  const view = scroll.getBoundingClientRect();
  for (const frame of framesWithoutHeight) {
    if (!scroll.contains(frame)) continue;
    const box = frame.getBoundingClientRect();
    if (box.bottom > view.top && box.top < view.bottom) return true;
  }
  return false;
}

const FRAME_HEIGHT_WAIT_MS = 35;

export async function waitForFrameHeightsIn(scroll: Element, isCancelled: () => boolean): Promise<boolean> {
  if (!hasFrameWithoutHeightIn(scroll)) return false;
  const deadline = performance.now() + FRAME_HEIGHT_WAIT_MS;
  while (!isCancelled() && performance.now() < deadline && hasFrameWithoutHeightIn(scroll)) {
    await new Promise(requestAnimationFrame);
  }
  return true;
}

export interface StoredFrameSizes {
  heights: readonly (readonly [width: number, height: number])[];
  report?: (width: number, height: number) => void;
}

const SAME_FRAME_WIDTH_PX = 4;

export function storedHeightAt(heights: StoredFrameSizes["heights"] | undefined, width: number): number | undefined {
  if (!heights?.length || width <= 0) return undefined;
  let best: readonly [number, number] | undefined;
  let below: readonly [number, number] | undefined;
  let above: readonly [number, number] | undefined;
  for (const entry of heights) {
    const distance = Math.abs(entry[0] - width);
    if (distance <= SAME_FRAME_WIDTH_PX && (!best || distance < Math.abs(best[0] - width))) best = entry;
    if (entry[0] < width && (!below || entry[0] > below[0])) below = entry;
    if (entry[0] > width && (!above || entry[0] < above[0])) above = entry;
  }
  if (best) return best[1];
  if (!below || !above) return (below ?? above)?.[1];
  return Math.round(below[1] + ((above[1] - below[1]) * (width - below[0])) / (above[0] - below[0]));
}

const FRAME_HEIGHT_SETTLE_MS = 1000;

export function frameHeightReporter(
  stored: StoredFrameSizes["heights"],
  send: (width: number, height: number) => Promise<void>,
): (width: number, height: number) => void {
  const sent = new Map<number, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (width, height) => {
    const measured = { width: Math.round(width), height: Math.round(height) };
    clearTimeout(timer);
    timer = setTimeout(() => {
      const known = sent.get(measured.width) ?? storedHeightAt(stored, measured.width);
      if (known !== undefined && Math.abs(known - measured.height) <= 1) return;
      sent.set(measured.width, measured.height);
      void send(measured.width, measured.height).catch(() => {});
    }, FRAME_HEIGHT_SETTLE_MS);
  };
}
