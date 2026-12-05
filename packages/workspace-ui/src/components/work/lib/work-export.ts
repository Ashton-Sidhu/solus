import type { WorkType } from "@solus/contracts/types";

export interface FilePayload {
  contents: string;
  encoding: "utf8" | "base64";
}

export interface WorkExportFormat {
  extension: string;
  label: string;
  mimeType: string;
  produce: () => Promise<FilePayload | null> | FilePayload | null;
}

export interface WorkCopyFormat {
  id: string;
  label: string;
  copy: () => Promise<void>;
}

export type WorkExportRequest =
  | { fileName: string; payload: FilePayload }
  | { source: "host" };

export function storedExportExtension(type: WorkType): string {
  if (type === "doc") return "md";
  if (type === "artifact") return "html";
  return "json";
}

export function downloadPayload(fileName: string, mimeType: string, payload: FilePayload): void {
  const blob =
    payload.encoding === "base64"
      ? new Blob([Uint8Array.from(atob(payload.contents), (c) => c.charCodeAt(0))], { type: mimeType })
      : new Blob([payload.contents], { type: mimeType });
  downloadBlob(fileName, blob);
}

export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
