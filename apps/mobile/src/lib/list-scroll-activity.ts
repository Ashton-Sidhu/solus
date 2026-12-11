const DEFAULT_SCROLL_OWNER = {};
const activeScrollers = new Set<object>();
const idleWaiters = new Set<() => void>();

export function isListScrolling(): boolean {
  return activeScrollers.size > 0;
}

export function setListScrolling(scrolling: boolean, owner: object = DEFAULT_SCROLL_OWNER): void {
  if (scrolling) {
    activeScrollers.add(owner);
    return;
  }
  if (!activeScrollers.delete(owner) || activeScrollers.size > 0) {
    return;
  }
  if (idleWaiters.size === 0) return;
  const waiters = Array.from(idleWaiters);
  idleWaiters.clear();
  for (const notify of waiters) {
    notify();
  }
}

export function waitUntilScrollIdle(): Promise<void> {
  if (!isListScrolling()) return Promise.resolve();
  return new Promise((resolve) => {
    idleWaiters.add(resolve);
  });
}
