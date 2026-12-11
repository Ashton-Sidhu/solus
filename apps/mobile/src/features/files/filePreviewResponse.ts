import { decodeFilePreviewText, FILE_TEXT_PREVIEW_MAX_BYTES } from "@solus-mobile/lib/shared/filePreview";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

export async function readFilePreviewResponse(
  response: Pick<Response, "ok" | "body">,
  signal: AbortSignal,
) {
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(m(msg("The file could not be loaded. Reconnect and try again.")));
  }
  if (signal.aborted) throw new Error(m(msg("Preview cancelled.")));
  const limit = FILE_TEXT_PREVIEW_MAX_BYTES + 1;
  const reader = response.body?.getReader();
  if (!reader) throw new Error(m(msg("Streaming file previews are unavailable in this runtime.")));
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length < limit) {
      if (signal.aborted) throw new Error(m(msg("Preview cancelled.")));
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value.subarray(0, limit - length);
      chunks.push(chunk);
      length += chunk.length;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel();
  }
  if (signal.aborted) throw new Error(m(msg("Preview cancelled.")));
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return decodeFilePreviewText(bytes);
}
