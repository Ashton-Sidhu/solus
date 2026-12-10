import { videoMimeType } from "@solus/contracts/media-types";

const GITHUB_MEDIA_HOSTS = new Set([
  "github.com",
  "githubusercontent.com",
  "objects.githubusercontent.com",
]);

function webUrl(href: string): URL | null {
  const url = URL.parse(href);
  return url?.protocol === "https:" || url?.protocol === "http:" ? url : null;
}

export function mediaProvider(href: string): string {
  const hostname = webUrl(href)?.hostname.toLowerCase().replace(/^www\./, "") ?? "";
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

export function isVideoFileLink(href: string): boolean {
  const url = webUrl(href);
  return url !== null && videoMimeType({ name: url.pathname }) !== null;
}

export function isGithubAttachment(href: string): boolean {
  const url = webUrl(href);
  return (
    url?.hostname.toLowerCase().replace(/^www\./, "") === "github.com" &&
    url.pathname.startsWith("/user-attachments/assets/")
  );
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
