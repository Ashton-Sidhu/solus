import { decodeBase64 } from "@solus-mobile/lib/shared/base64";

const PNG_PREFIX = "data:image/png;base64,";
const PNG_HEADER_CHARS = 36;
const PNG_COLOR_TYPE_OFFSET = 25;

export function projectFaviconFillsTile(url: string): boolean {
  if (url.startsWith("data:image/jpeg;")) return true;
  if (!url.startsWith(PNG_PREFIX)) return false;
  const header = decodeBase64(url.slice(PNG_PREFIX.length, PNG_PREFIX.length + PNG_HEADER_CHARS));
  if (header === null) return false;
  const colorType = header[PNG_COLOR_TYPE_OFFSET];
  return colorType === 0 || colorType === 2;
}
