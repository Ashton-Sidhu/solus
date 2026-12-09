import { onEveryDocument } from "./owner-window";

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
  onEveryDocument((ownerDocument) => {
    const reveal = ({ target }: Event) => {
      markScrolling(target instanceof Element ? target : ownerDocument.documentElement);
    };
    ownerDocument.addEventListener("scroll", reveal, { capture: true, passive: true });
    return () => ownerDocument.removeEventListener("scroll", reveal, { capture: true });
  });
}
