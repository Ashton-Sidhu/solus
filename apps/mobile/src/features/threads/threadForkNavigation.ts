import type { ScopedThreadRef } from "@t3tools/contracts";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";

const TIMEOUT_MS = 2_000;
const POLL_INTERVAL_MS = 40;

export async function waitForThreadShell(ref: ScopedThreadRef): Promise<boolean> {
  const atom = environmentThreadShells.threadShellAtom(ref);
  const read = () => appAtomRegistry.get(atom) !== null;
  const deadline = Date.now() + TIMEOUT_MS;
  while (!read() && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.min(POLL_INTERVAL_MS, deadline - Date.now()));
    });
  }
  return read();
}

function shownPage() {
  const route = rootNavigationRef.isReady() ? rootNavigationRef.getCurrentRoute() : undefined;
  if (!route) return null;
  const params = route.params as { environmentId?: unknown; threadId?: unknown } | undefined;
  return JSON.stringify([route.key, route.name, params?.environmentId, params?.threadId]);
}

export function watchShownPage(): () => boolean {
  const shown = shownPage();
  return () => shown !== null && shownPage() === shown;
}
