import { mediaTypeFor } from "./media-types";
import { isAbsoluteHostPath } from "./host-path";


const SRC_VALUE = /(\bsrc\s*=\s*)(["'])(.*?)\2/gi;
const CSS_URL = /(\burl\(\s*)(["']?)([^"')]*?)\2(\s*\))/gi;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function rewriteReferences(html: string, rewrite: (reference: string) => string | undefined): string {
  return html
    .replace(SRC_VALUE, (match, prefix: string, quote: string, reference: string) => {
      const next = rewrite(reference);
      return next === undefined ? match : `${prefix}${quote}${next}${quote}`;
    })
    .replace(CSS_URL, (match, prefix: string, quote: string, reference: string, suffix: string) => {
      const next = rewrite(reference);
      return next === undefined ? match : `${prefix}${quote}${next}${quote}${suffix}`;
    });
}

export function localImagePath(reference: string): string | null {
  let path: string;
  if (/^file:\/\//i.test(reference)) {
    try {
      path = decodeURIComponent(new URL(reference).pathname);
    } catch {
      return null;
    }
  } else if (isAbsoluteHostPath(reference) && !reference.startsWith("//")) {
    path = reference;
  } else {
    return null;
  }
  return mediaTypeFor(path)?.kind === "image" ? path : null;
}

export function localImageReferences(html: string): Map<string, string> {
  const references = new Map<string, string>();
  rewriteReferences(html, (reference) => {
    const path = localImagePath(reference);
    if (path) references.set(reference, path);
    return undefined;
  });
  return references;
}

function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export interface InlinedHtml {
  html: string;
  missing: string[];
}

export async function inlineLocalImages(
  html: string,
  loadImage: (path: string) => Promise<Blob | null>,
): Promise<InlinedHtml> {
  const references = localImageReferences(html);
  if (references.size === 0) return { html, missing: [] };
  const urls = new Map<string, string>();
  const missing: string[] = [];
  await Promise.all(
    [...references].map(async ([reference, path]) => {
      try {
        const image = await loadImage(path);
        if (!image || image.size > MAX_IMAGE_BYTES) {
          missing.push(path);
          return;
        }
        const mime = mediaTypeFor(path)!.mime;
        urls.set(reference, `data:${mime};base64,${base64Of(new Uint8Array(await image.arrayBuffer()))}`);
      } catch {
        missing.push(path);
      }
    }),
  );
  return {
    html: urls.size === 0 ? html : rewriteReferences(html, (reference) => urls.get(reference)),
    missing: missing.sort(),
  };
}
