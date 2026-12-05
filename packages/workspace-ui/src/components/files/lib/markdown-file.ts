import { hostPathBaseName, isAbsoluteHostPath, joinHostPath, trimTrailingSeparators } from "@solus/contracts/host-path";

export type MarkdownFileViewMode = "rendered" | "source";

export const MARKDOWN_FILE_VIEW_OPTIONS: {
  value: MarkdownFileViewMode;
  label: string;
}[] = [
  { value: "rendered", label: "Editor" },
  { value: "source", label: "Markdown" },
];

export const MARKDOWN_FILE_VIEW_MODE_KEY = "solus-markdown-file-view-mode";

export function isMarkdownFile(path: string): boolean {
  return /\.(md|markdown)$/i.test(path.split(/[?#]/, 1)[0] ?? path);
}

export function initialMarkdownFileViewMode(
  path: string,
  line?: number,
): MarkdownFileViewMode {
  if (!isMarkdownFile(path) || line) return "source";
  try {
    return localStorage.getItem(MARKDOWN_FILE_VIEW_MODE_KEY) === "source"
      ? "source"
      : "rendered";
  } catch {
    return "rendered";
  }
}

export function persistMarkdownFileViewMode(mode: MarkdownFileViewMode): void {
  try {
    localStorage.setItem(MARKDOWN_FILE_VIEW_MODE_KEY, mode);
  } catch {
  }
}

function pathWithoutQueryOrHash(path: string): string {
  return path.split(/[?#]/, 1)[0] ?? path;
}

export function markdownFileDirectory(filePath: string, cwd: string): string {
  const cleanPath = trimTrailingSeparators(pathWithoutQueryOrHash(filePath));
  const name = hostPathBaseName(cleanPath);
  const directory = trimTrailingSeparators(cleanPath.slice(0, cleanPath.length - name.length));
  if (isAbsoluteHostPath(cleanPath)) return directory || "/";
  return directory ? joinHostPath(cwd, directory) : cwd;
}

export function workTitleForMarkdownFile(filePath: string, content: string): string {
  const heading = content.match(/^#\s+(.+?)\s*#*\s*$/m)?.[1]?.trim();
  if (heading) return heading;
  const cleanPath = pathWithoutQueryOrHash(filePath);
  const fileName = hostPathBaseName(cleanPath);
  return fileName.replace(/\.(md|markdown)$/i, "") || "Untitled document";
}
