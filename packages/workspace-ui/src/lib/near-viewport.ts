const callbacks = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;

const NEAR_MARGIN: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: "320px", scrollMargin: "320px" };

export function nearViewport(node: HTMLElement, onNear: () => void) {
  if (!("IntersectionObserver" in window)) {
    onNear();
    return;
  }
  const shared = (observer ??= new IntersectionObserver(
    (entries, source) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const show = callbacks.get(entry.target);
        source.unobserve(entry.target);
        callbacks.delete(entry.target);
        show?.();
      }
    },
    NEAR_MARGIN,
  ));
  callbacks.set(node, onNear);
  shared.observe(node);
  return {
    destroy() {
      callbacks.delete(node);
      shared.unobserve(node);
    },
  };
}
