import { videoMimeType } from "@solus/contracts/media-types";

export interface MarkdownMediaLink {
  href: string;
  provider: string;
}

const GITHUB_MEDIA_HOSTS = new Set([
  "github.com",
  "githubusercontent.com",
  "objects.githubusercontent.com",
]);

function mediaProvider(url: URL): string {
  const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  if (
    GITHUB_MEDIA_HOSTS.has(hostname) ||
    hostname.endsWith(".githubusercontent.com") ||
    (/^gh-file-drop-api-prod-/.test(hostname) &&
      hostname.endsWith(".pinglabs.workers.dev"))
  ) {
    return "GitHub";
  }
  return hostname;
}

function standaloneMediaHref(raw: string): string | null {
  const paragraph = raw.trim();
  if (/^https?:\/\/\S+$/i.test(paragraph)) return paragraph;

  const image = paragraph.match(
    /^!\[[^\]\r\n]*\]\(\s*(https?:\/\/\S+?)\s*\)$/i,
  );
  return image?.[1] ?? null;
}

export function standaloneMarkdownMediaLink(raw: string): MarkdownMediaLink | null {
  const href = standaloneMediaHref(raw);
  if (!href) return null;

  try {
    const url = new URL(href);
    const isDirectVideo = videoMimeType({ name: url.pathname }) !== null;
    const isGithubAttachment =
      url.hostname.toLowerCase().replace(/^www\./, "") === "github.com" &&
      url.pathname.startsWith("/user-attachments/assets/");
    if (!isDirectVideo && !isGithubAttachment) return null;
    return { href: url.href, provider: mediaProvider(url) };
  } catch {
    return null;
  }
}

export function standaloneLocalVideoHref(raw: string): string | null {
  const paragraph = raw.trim();
  const image = paragraph.match(/^!\[[^\]\r\n]*\]\(\s*(\S+?)\s*\)$/);
  const href = image?.[1] ?? paragraph;
  if (!/^(?:\/|file:\/\/|asset:\/\/)\S+$/i.test(href)) return null;
  const name = href.split(/[?#]/, 1)[0];
  return videoMimeType({ name }) ? href : null;
}

const HTML_ENTITY = /&(?:#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/;
let entityDecoder: HTMLTextAreaElement | null = null;

export function decodeHtmlEntities(text: string): string {
  if (!HTML_ENTITY.test(text)) return text;
  entityDecoder ??= document.createElement("textarea");
  entityDecoder.innerHTML = text;
  return entityDecoder.value;
}
