import {
  defaultSanitizeUrl,
  type SanitizeUrlFn,
} from "@humanspeak/svelte-markdown";
import { z } from "zod";
import { localEditorFileUrl } from "@solus/contracts/local-editor-links";

const markdownUrlSchema = z.string();




const ALLOWED_CUSTOM_PROTOCOLS = /^\s*(plan|work|pr|session|task|host|file|asset):/i;

export const markdownSanitizeUrl: SanitizeUrlFn = (url, context) => {
  const parsed = markdownUrlSchema.safeParse(url);
  if (parsed.success && ALLOWED_CUSTOM_PROTOCOLS.test(parsed.data)) {
    return parsed.data;
  }
  const editorUrl = parsed.success ? localEditorFileUrl(parsed.data) : null;
  if (editorUrl) return editorUrl;
  return defaultSanitizeUrl(url, context);
};



export const remoteMarkdownSanitizeUrl: SanitizeUrlFn = defaultSanitizeUrl;
