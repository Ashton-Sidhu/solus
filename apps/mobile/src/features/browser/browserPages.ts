import { BROWSER_BLANK_URL, type BrowserPage } from "@solus/contracts/browser-types";

function latestPageBy(pages: ReadonlyArray<BrowserPage>, at: (page: BrowserPage) => number) {
  return pages.reduce<BrowserPage | null>(
    (latest, page) => (latest === null || at(page) > at(latest) ? page : latest),
    null,
  );
}

export function latestBrowserPage(
  pages: ReadonlyArray<BrowserPage>,
  sessionId: string,
): BrowserPage | null {
  const used = pages.filter((page) => page.agentUse?.sessionId === sessionId);
  return (
    latestPageBy(used, (page) => page.agentUse!.at) ?? latestPageBy(pages, (page) => page.createdAt)
  );
}

export function followOpenedPage(
  pages: ReadonlyArray<BrowserPage>,
  knownPageIds: ReadonlySet<string>,
  shown: BrowserPage | null,
): string | null {
  if (!shown) return null;
  const isOpen = (browserPageId: string) => pages.some((page) => page.browserPageId === browserPageId);
  if (!isOpen(shown.browserPageId)) {
    const sourcePageId = shown.openerPageId ?? shown.linkSource?.browserPageId;
    return sourcePageId && isOpen(sourcePageId) ? sourcePageId : null;
  }
  const opensFromShown = (page: BrowserPage) =>
    page.openerPageId === shown.browserPageId ||
    (page.linkSource?.browserPageId === shown.browserPageId &&
      !page.linkSource.isBackground &&
      knownPageIds.has(shown.browserPageId));
  const opened = pages.find(
    (page) => !knownPageIds.has(page.browserPageId) && opensFromShown(page),
  );
  return opened?.browserPageId ?? null;
}

export function browserPageUrl(page: BrowserPage) {
  return page.url === BROWSER_BLANK_URL ? "" : page.url;
}

export function browserPageTitle(page: BrowserPage, newTab = () => "New tab") {
  if (page.title.trim()) return page.title;
  if (page.url === BROWSER_BLANK_URL) return newTab();
  try {
    return new URL(page.url).host || page.url;
  } catch {
    return page.url;
  }
}

export function browserPageStatusLabel(page: BrowserPage): string {
  if (page.devToolsOpen)
    return "DevTools are open on this page. Close them on the desktop to use it here.";
  if (page.hostKind === "none") return "Nothing is showing this page now.";
  if (page.problem && page.problem.kind !== "no-surface") return page.problem.message;
  if (page.agentUse && page.agentUse.running > 0) return "An agent is using this page.";
  return "Tap to click. Drag to scroll.";
}
