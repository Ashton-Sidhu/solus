export type WebLinkIcon =
  | { kind: "github" }
  | { kind: "favicon"; url: string }
  | { kind: "globe" };

export function webLinkIcon(href: string): WebLinkIcon | null {
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (hostname === "github.com" || hostname.endsWith(".github.com")) return { kind: "github" };
    if (
      !hostname.includes(".") || hostname.includes(":") || /^[\d.]+$/.test(hostname) ||
      /\.(?:localhost|local|internal|test|invalid|example|home|lan)$/.test(hostname)
    ) return { kind: "globe" };
    return {
      kind: "favicon",
      url: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`,
    };
  } catch {
    return null;
  }
}
