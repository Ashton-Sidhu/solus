import { resolveArtifactTitle } from "@solus/contracts/work-preview";
import { exportFileName } from "../../pickers/lib/export-file-name";

export function htmlBlockFileName(html: string): string {
  return exportFileName(resolveArtifactTitle(undefined, html), "html", "artifact");
}

export { fenceLanguage, fenceRenderMode, isHtmlFence, type FenceRenderMode } from "@solus/document-model/fences";

const SOURCE_TAIL_CHARS = 1600

export function sourceTail(text: string): string {
  if (text.length <= SOURCE_TAIL_CHARS) return text
  const tail = text.slice(-SOURCE_TAIL_CHARS)
  const lineStart = tail.indexOf("\n")
  return lineStart < 0 ? tail : tail.slice(lineStart + 1)
}

export function fenceIsSettled(raw: string | undefined): boolean {
  if (!raw) return false;
  const open = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(raw);
  if (!open) return true;
  const marker = open[1][0];
  const width = open[1].length;
  const body = raw.slice(open[0].length);
  return new RegExp(`(?:^|\\n)[ \\t]{0,3}[${marker}]{${width},}[ \\t]*(?:\\n|$)`)
    .test(body);
}
