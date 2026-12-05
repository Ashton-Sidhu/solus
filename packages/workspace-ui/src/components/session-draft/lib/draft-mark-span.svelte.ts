import { getContext, hasContext, setContext } from "svelte";

export interface DraftMarkBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function sameBox(a: DraftMarkBox | null, b: DraftMarkBox | null): boolean {
  return (
    a === b ||
    (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)
  );
}

export class DraftMarkSpan {
  hasPane = $state(false);
  paneBox = $state<DraftMarkBox | null>(null);
  railBox = $state<DraftMarkBox | null>(null);
  #frame: HTMLElement | null = null;
  #pane: HTMLElement | null = null;
  #rail: HTMLElement | null = null;
  #observer: ResizeObserver | null = null;

  attachFrame(element: HTMLElement): () => void {
    this.#frame = element;
    this.#observe(element);
    return () => {
      if (this.#frame !== element) return;
      this.#observer?.unobserve(element);
      this.#frame = null;
      this.#measure();
    };
  }

  attachPane(element: HTMLElement): () => void {
    this.#pane = element;
    this.hasPane = true;
    this.#observe(element);
    return () => {
      if (this.#pane !== element) return;
      this.#observer?.unobserve(element);
      this.#pane = null;
      this.hasPane = false;
      this.#measure();
    };
  }

  attachRail(element: HTMLElement): () => void {
    this.#rail = element;
    this.#observe(element);
    return () => {
      if (this.#rail !== element) return;
      this.#observer?.unobserve(element);
      this.#rail = null;
      this.#measure();
    };
  }

  #observe(element: HTMLElement) {
    this.#observer ??= new ResizeObserver(() => this.#measure());
    this.#observer.observe(element);
  }

  #measure() {
    const pane = this.#pane?.getBoundingClientRect();
    if (!pane || pane.width === 0 || pane.height === 0) {
      this.#update(null, null);
      return;
    }
    const left = Math.round(pane.left);
    const top = Math.round(pane.top);
    const right = this.#frame?.getBoundingClientRect().right ?? pane.right;
    const width = Math.max(pane.width, right - pane.left);
    const paneBox = { left: left - pane.left, top: top - pane.top, width, height: pane.height };
    const rail = this.#rail?.getBoundingClientRect();
    const railBox =
      rail && rail.width > 0
        ? { left: left - rail.left, top: top - rail.top, width, height: pane.height }
        : null;
    this.#update(paneBox, railBox);
  }

  #update(paneBox: DraftMarkBox | null, railBox: DraftMarkBox | null) {
    if (!sameBox(paneBox, this.paneBox)) this.paneBox = paneBox;
    if (!sameBox(railBox, this.railBox)) this.railBox = railBox;
  }
}

const draftMarkSpanKey = Symbol("draft-mark-span");

export function provideDraftMarkSpan(): DraftMarkSpan {
  return setContext(draftMarkSpanKey, new DraftMarkSpan());
}

export function getDraftMarkSpan(): DraftMarkSpan | null {
  return hasContext(draftMarkSpanKey) ? getContext<DraftMarkSpan>(draftMarkSpanKey) : null;
}
