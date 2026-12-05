import {
  browserTabTitleValue,
  browserTabUrl,
  latestTabBy,
} from "../../features/browser/browserTabValues";
import { BROWSER_BLANK_URL, type BrowserPage } from "@solus/contracts/browser-types";

export function latestBrowserPage(
  pages: ReadonlyArray<BrowserPage>,
  sessionId: string,
): BrowserPage | null {
  const used = pages.filter((page) => page.agentUse?.sessionId === sessionId);
  return (
    latestTabBy(used, (page) => page.agentUse!.at) ?? latestTabBy(pages, (page) => page.createdAt)
  );
}

export function followBrowserPopup(
  pages: ReadonlyArray<BrowserPage>,
  knownPageIds: ReadonlySet<string>,
  shown: BrowserPage | null,
): string | null {
  if (!shown) return null;
  const isOpen = (browserPageId: string) => pages.some((page) => page.browserPageId === browserPageId);
  if (!isOpen(shown.browserPageId)) {
    return shown.openerPageId && isOpen(shown.openerPageId) ? shown.openerPageId : null;
  }
  const popup = pages.find(
    (page) => page.openerPageId === shown.browserPageId && !knownPageIds.has(page.browserPageId),
  );
  return popup?.browserPageId ?? null;
}

function browserTab(page: BrowserPage) {
  return {
    navStatus:
      page.url === BROWSER_BLANK_URL
        ? { _tag: "Idle" as const }
        : { _tag: "Success" as const, url: page.url, title: page.title },
  };
}

export function browserPageUrl(page: BrowserPage) {
  return browserTabUrl(browserTab(page));
}

export function browserPageTitle(page: BrowserPage, newTab = () => "New tab") {
  return browserTabTitleValue(browserTab(page), () => (page.title.trim() ? page.title : newTab()));
}

export function browserPageStatusLabel(page: BrowserPage): string {
  if (page.devToolsOpen)
    return "DevTools are open on this page. Close them on the desktop to use it here.";
  if (page.hostKind === "none") return "Nothing is showing this page now.";
  if (page.problem && page.problem.kind !== "no-surface") return page.problem.message;
  if (page.agentUse && page.agentUse.running > 0) return "An agent is using this page.";
  return "Tap to click. Drag to scroll.";
}
