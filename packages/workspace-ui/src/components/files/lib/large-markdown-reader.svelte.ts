import { markdownSections, renderSection, sectionText, countSectionMatches, sectionMatches, revealSectionMatch } from "./rendered-markdown-pages";
import { literalFindPattern } from "../../artifact/lib/file-find";

export function createLargeMarkdownReader(root: HTMLElement, count: number, read: (index: number) => Promise<string>) {
  let stopped = false;
  async function* pages() {
    for (let index = 0; index < count && !stopped; index++) yield await read(index);
  }
  const stream = markdownSections(pages());
  const sections: { source: string; text?: string }[] = [];
  let end = $state(false);
  let loading = $state(false);
  let error = $state("");
  let pending: Promise<void> | undefined;
  let page = $state(0);
  let pageCount = $state(0);
  let activeOffsets = new Int32Array();
  let mounted: ReturnType<typeof sectionText>;
  let query = $state("");
  let searching = $state(false);
  let total = $state(0);
  let current = $state(0);
  let generation = 0;
  let range: Range | undefined;
  let ends: number[] = [];

  async function loadNext() {
    if (pending) return pending;
    if (end || error) return;
    loading = true;
    pending = stream.next().then(result => {
      if (stopped) return;
      if (result.done) end = true;
      else {
        sections.push({ source: result.value });
        pageCount = sections.length;
      }
    }).catch(cause => {
      error = cause instanceof Error ? cause.message : "Could not load Markdown.";
    }).finally(() => { pending = undefined; loading = false; });
    return pending;
  }

  function clearHighlight() {
    if (range) {
      CSS.highlights?.get("file-markdown-current")?.delete(range);
      const selection = window.getSelection();
      if (selection?.rangeCount && selection.getRangeAt(0) === range) selection.removeAllRanges();
    }
    range = undefined;
  }

  function show(index: number) {
    clearHighlight();
    page = index;
    root.replaceChildren(renderSection(sections[index]!.source));
    mounted = sectionText(root);
    sections[index]!.text = mounted.text;
    activeOffsets = sectionMatches(mounted.text, query);
    root.scrollTop = 0;
  }

  function select(target: number) {
    if (!total || searching) return;
    current = (target + total) % total;
    let index = 0;
    let limit = ends.length;
    while (index < limit) {
      const mid = (index + limit) >>> 1;
      if (ends[mid]! <= current) index = mid + 1;
      else limit = mid;
    }
    if (index !== page) show(index);
    clearHighlight();
    const offset = activeOffsets[current - (ends[index - 1] ?? 0)]!;
    range = revealSectionMatch(root, mounted.nodes, offset, query.length);
    if (CSS.highlights) {
      const highlights = CSS.highlights.get("file-markdown-current") ?? new Highlight();
      highlights.add(range);
      CSS.highlights.set("file-markdown-current", highlights);
    } else {
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
  }

  async function search(value: string) {
    const run = ++generation;
    clearHighlight();
    query = value;
    total = 0;
    current = 0;
    searching = !!value;
    if (!value) return;
    const pattern = literalFindPattern(value);
    const counts: number[] = [];
    let found = 0;
    let deadline = performance.now() + 12;
    for (let index = 0; run === generation && !stopped; index++) {
      if (!sections[index]) await loadNext();
      if (run !== generation || stopped || !sections[index]) break;
      const section = sections[index]!;
      section.text ??= sectionText(renderSection(section.source)).text;
      found += countSectionMatches(section.text, pattern);
      counts.push(found);
      if (performance.now() >= deadline) {
        await new Promise(resolve => setTimeout(resolve, 0));
        deadline = performance.now() + 12;
      }
    }
    if (run !== generation || stopped) return;
    searching = false;
    if (error) return;
    ends = counts;
    total = found;
    if (total) {
      activeOffsets = sectionMatches(mounted.text, query);
      select(0);
    }
  }

  async function move(index: number) {
    if (!sections[index]) await loadNext();
    if (!stopped && sections[index]) show(index);
  }

  function destroy() {
    stopped = true;
    clearHighlight();
    void stream.return(undefined);
  }

  return {
    get end() { return end; },
    get page() { return page; },
    get pageCount() { return pageCount; },
    get loading() { return loading; },
    get searching() { return searching; },
    get error() { return error; },
    get query() { return query; },
    get total() { return total; },
    get current() { return current; },
    move, search, select, destroy,
  };
}
