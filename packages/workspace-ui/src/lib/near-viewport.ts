export function nearViewport(node: HTMLElement, onNear: () => void) {
  if (!("IntersectionObserver" in window)) {
    onNear();
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        onNear();
        observer.disconnect();
      }
    },
    { rootMargin: "320px" },
  );
  observer.observe(node);
  return { destroy: () => observer.disconnect() };
}
