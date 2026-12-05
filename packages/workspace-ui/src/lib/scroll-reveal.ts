const IDLE_MS = 900;

const idleTimers = new WeakMap<Element, number>();

function markScrolling(element: Element): void {
  if (!element.hasAttribute("data-scrolling")) {
    element.setAttribute("data-scrolling", "");
  }
  window.clearTimeout(idleTimers.get(element));
  idleTimers.set(
    element,
    window.setTimeout(() => {
      element.removeAttribute("data-scrolling");
      idleTimers.delete(element);
    }, IDLE_MS),
  );
}

export function startScrollReveal(): void {
  document.addEventListener(
    "scroll",
    (event) => {
      const target = event.target;
      markScrolling(
        target instanceof Element ? target : document.documentElement,
      );
    },
    { capture: true, passive: true },
  );
}
