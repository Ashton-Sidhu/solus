/** Android's native diff view parses hex with Color.parseColor (ARGB). */
export function nativeDiffTokenColor(color: string | null, isAndroid: boolean): string | null {
  if (!isAndroid || color?.length !== 9) return color;
  return `#${color.slice(7)}${color.slice(1, 7)}`;
}
