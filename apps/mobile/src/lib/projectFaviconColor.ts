import { KeyedListeners } from "@solus-mobile/lib/listeners";
import { decodeBase64, decodeBase64String } from "@solus-mobile/lib/shared/base64";
import { useCallback, useEffect, useSyncExternalStore } from "react";

const SVG_DATA_URL_PREFIX = "data:image/svg+xml;base64,";
const HEX_COLOR_RE = /#(?:[\da-f]{6}|[\da-f]{3})(?![\da-f])/gi;

function channelsOf(hex: string): [number, number, number] {
  const digits = hex.length === 4 ? Array.from(hex.slice(1), (digit) => digit + digit).join("") : hex.slice(1);
  return [
    Number.parseInt(digits.slice(0, 2), 16),
    Number.parseInt(digits.slice(2, 4), 16),
    Number.parseInt(digits.slice(4, 6), 16),
  ];
}

const chromaOf = (hex: string) => {
  const channels = channelsOf(hex);
  return Math.max(...channels) - Math.min(...channels);
};

export function svgMainColor(svg: string): string | null {
  const colors = svg.match(HEX_COLOR_RE) ?? [];
  return colors.reduce<string | null>(
    (held, color) => (held === null || chromaOf(color) > chromaOf(held) ? color : held),
    null,
  );
}

export function thumbhashAverageColor(thumbhash: string): string | null {
  const bytes = decodeBase64(thumbhash);
  if (bytes === null) return null;
  const header = (bytes[0] ?? 0) | ((bytes[1] ?? 0) << 8) | ((bytes[2] ?? 0) << 16);
  const hasAlpha = header >> 23 !== 0;
  if (bytes.length < 5 || (hasAlpha && ((bytes[5] ?? 0) & 15) === 0)) return null;
  const lightness = (header & 63) / 63;
  const yellowBlue = ((header >> 6) & 63) / 31.5 - 1;
  const redGreen = ((header >> 12) & 63) / 31.5 - 1;
  const blue = lightness - (2 / 3) * yellowBlue;
  const red = (3 * lightness - blue + redGreen) / 2;
  const channels = [red, red - redGreen, blue].map((channel) => Math.round(255 * Math.min(1, Math.max(0, channel))));
  return `rgb(${channels.join(", ")})`;
}

export async function readProjectFaviconColor(url: string): Promise<string | null> {
  if (url.startsWith(SVG_DATA_URL_PREFIX)) {
    const svg = decodeBase64String(url.slice(SVG_DATA_URL_PREFIX.length));
    return svg === null ? null : svgMainColor(svg);
  }
  const { Image } = await import("expo-image");
  return thumbhashAverageColor(await Image.generateThumbhashAsync(url));
}

const MAX_COLORS = 64;
const colors = new Map<string, string | null>();
const loadingColors = new Set<string>();
const colorChanges = new KeyedListeners();

function loadProjectFaviconColor(url: string) {
  if (colors.has(url) || loadingColors.has(url)) return;
  loadingColors.add(url);
  void readProjectFaviconColor(url)
    .catch(() => null)
    .then((color) => {
      loadingColors.delete(url);
      colors.set(url, color);
      if (colors.size > MAX_COLORS) colors.delete(colors.keys().next().value!);
      colorChanges.notify(url);
    });
}

export function useProjectFaviconColor(url: string): string | null {
  const subscribe = useCallback((listener: () => void) => colorChanges.subscribe(url, listener), [url]);
  const color = useSyncExternalStore(subscribe, () => colors.get(url) ?? null);
  useEffect(() => loadProjectFaviconColor(url), [url]);
  return color;
}
