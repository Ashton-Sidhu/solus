import type { Editor, EditorEvents } from "@tiptap/core";

export interface PlanHeading {
  level: number;
  text: string;
  pos: number;
}

export function extractHeadings(editor: Editor): PlanHeading[] {
  const result: PlanHeading[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      result.push({
        level: Number(node.attrs.level),
        text: node.textContent,
        pos,
      });
    }
  });
  return result[0]?.level === 1 ? result.slice(1) : result;
}

export function observeHeadings(editor: Editor, onChange: (headings: PlanHeading[]) => void): () => void {
  let headings = extractHeadings(editor);
  onChange(headings);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    const next = extractHeadings(editor);
    if (next.length === headings.length && next.every((heading, index) => {
      const previous = headings[index];
      return heading.pos === previous.pos && heading.level === previous.level && heading.text === previous.text;
    })) return;
    headings = next;
    onChange(next);
  };
  const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
    if (!transaction.docChanged) return;
    clearTimeout(timer);
    if (transaction.getMeta("preventUpdate")) refresh();
    else timer = setTimeout(refresh, 150);
  };
  editor.on("transaction", onTransaction);
  return () => {
    clearTimeout(timer);
    editor.off("transaction", onTransaction);
  };
}

export function observeActiveHeading(
  editor: Editor,
  container: HTMLElement,
  headings: PlanHeading[],
  suppressed: () => boolean,
  onChange: (position: number | null) => void,
): () => void {
  let frame = 0;
  const compute = () => {
    frame = 0;
    if (!suppressed()) onChange(activeHeadingAt(editor, container, headings));
  };
  const handler = () => {
    if (!frame) frame = requestAnimationFrame(compute);
  };
  compute();
  container.addEventListener("scroll", handler, { passive: true });
  return () => {
    container.removeEventListener("scroll", handler);
    cancelAnimationFrame(frame);
  };
}

function activeHeadingAt(editor: Editor, container: HTMLElement, headings: PlanHeading[]): number | null {
  if (container.scrollTop + container.clientHeight >= container.scrollHeight - 2) return headings.at(-1)?.pos ?? null;
  const top = container.getBoundingClientRect().top;
  let active = headings[0]?.pos ?? null;
  for (const heading of headings) {
    try {
      if (editor.view.coordsAtPos(heading.pos).top - top > 64) break;
      active = heading.pos;
    } catch {
      break;
    }
  }
  return active;
}

export function sectionNumbers(headings: PlanHeading[]): (string | null)[] {
  let section = 0;
  return headings.map((h) => {
    if (h.level !== 2) return null;
    section += 1;
    return String(section).padStart(2, "0");
  });
}
