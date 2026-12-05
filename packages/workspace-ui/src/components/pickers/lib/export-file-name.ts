export function exportFileName(title: string, extension: string, fallbackBase = "work"): string {
  const base = title.trim().toLowerCase().replace(/[^\w.\-]+/g, "_") || fallbackBase;
  return `${base}.${extension.toLowerCase()}`;
}
