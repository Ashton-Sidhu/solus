import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

const PNG_PREFIX = "data:image/png;base64,";
const PNG_HEADER_CHARS = 36;
const PNG_COLOR_TYPE_OFFSET = 25;

export function projectFaviconFillsTile(url: string): boolean {
  if (url.startsWith("data:image/jpeg;")) return true;
  if (!url.startsWith(PNG_PREFIX)) return false;
  const header = Base64.decode(url.slice(PNG_PREFIX.length, PNG_PREFIX.length + PNG_HEADER_CHARS));
  if (Result.isFailure(header)) return false;
  const colorType = header.success[PNG_COLOR_TYPE_OFFSET];
  return colorType === 0 || colorType === 2;
}
