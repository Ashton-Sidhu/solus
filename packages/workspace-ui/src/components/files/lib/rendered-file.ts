/** Files the Files pane can draw as well as show as source. */
export type RenderedFileKind = "html" | "notebook" | "table";
export type RenderedFileViewMode = "preview" | "source";

export const RENDERED_FILE_VIEW_OPTIONS: {
  value: RenderedFileViewMode;
  label: string;
}[] = [
  { value: "preview", label: "Preview" },
  { value: "source", label: "Source" },
];

const RENDERED_FILE_VIEW_MODE_KEY = "solus-rendered-file-view-mode";

export function renderedFileKind(path: string): RenderedFileKind | null {
  const name = path.split(/[?#]/, 1)[0] ?? path;
  if (/\.(html|htm)$/i.test(name)) return "html";
  if (/\.ipynb$/i.test(name)) return "notebook";
  if (/\.(csv|tsv)$/i.test(name)) return "table";
  return null;
}

export function initialRenderedFileViewMode(path: string, line?: number): RenderedFileViewMode {
  if (!renderedFileKind(path) || line) return "source";
  try {
    return localStorage.getItem(RENDERED_FILE_VIEW_MODE_KEY) === "source" ? "source" : "preview";
  } catch {
    return "preview";
  }
}

export function persistRenderedFileViewMode(mode: RenderedFileViewMode): void {
  try {
    localStorage.setItem(RENDERED_FILE_VIEW_MODE_KEY, mode);
  } catch {
  }
}
