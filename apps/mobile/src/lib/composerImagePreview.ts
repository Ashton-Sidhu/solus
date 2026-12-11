import { Listeners } from "@solus-mobile/lib/listeners";

const PREVIEW_CACHE_DIRECTORY = "t3-composer-previews";

async function materializeDataUrlPreview(id: string, dataUrl: string): Promise<string | null> {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  const { Directory, File, Paths } = await import("expo-file-system");
  const mimeType = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "image/jpeg";
  const extension = (mimeType.split("/")[1] ?? "jpg").replace("jpeg", "jpg");
  const directory = new Directory(Paths.cache, PREVIEW_CACHE_DIRECTORY);
  directory.create({ idempotent: true, intermediates: true });
  const file = new File(directory, `${id}.${extension}`);
  if (file.exists) return file.uri;
  const partial = new File(directory, `${id}.${extension}.partial`);
  if (partial.exists) partial.delete();
  partial.create();
  try {
    await partial.write(dataUrl.slice(comma + 1), { encoding: "base64" });
  } catch (error) {
    partial.delete();
    throw error;
  }
  await partial.move(file);
  return file.uri;
}

const materializedPreviews = new Map<string, string | null>();
const startedPreviews = new Set<string>();

export const materializedPreviewChanges = new Listeners();

export function materializedPreview(id: string): string | null | undefined {
  return materializedPreviews.get(id);
}

export function materializePreview(id: string, dataUrl: string): void {
  if (startedPreviews.has(id)) return;
  startedPreviews.add(id);
  materializeDataUrlPreview(id, dataUrl)
    .catch((error: unknown) => {
      console.warn("[composer-attachments] could not cache an image preview", error);
      return null;
    })
    .then((uri) => {
      materializedPreviews.set(id, uri);
      materializedPreviewChanges.notify();
    });
}
