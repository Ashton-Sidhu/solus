import { marked } from "marked";
import DOMPurify from "dompurify";
import { literalFindPattern } from "../../artifact/lib/file-find";

export async function* markdownSections(pages: AsyncIterable<string>) {
  let lines: string[] = [];
  let length = 0;
  let partialLine: string[] = [];
  let partialLength = 0;
  let fence = "";
  let fenceLine = "";
  for await (const page of pages) {
    const complete = page.split("\n");
    const tail = complete.pop()!;
    if (partialLength + (complete[0]?.length ?? tail.length) > 1024 * 1024) {
      throw new Error("This line is too large to render. Select Markdown to read the source.");
    }
    if (!complete.length) {
      partialLength += tail.length;
      partialLine.push(tail);
      continue;
    }
    partialLine.push(complete[0]!);
    complete[0] = partialLine.join("");
    partialLine = [tail];
    partialLength = tail.length;
    for (const line of complete) {
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (marker) {
        if (!fence) {
          fence = marker[1]!;
          fenceLine = line;
        } else if (marker[1]!.startsWith(fence) && !marker[2]!.trim()) {
          fence = "";
        }
      }
      lines.push(line);
      length += line.length + 1;
      if (length >= 4096 && (fence || !line.trim() || length >= 128 * 1024)) {
        yield lines.join("\n") + (fence ? "\n" + fence : "");
        lines = fence ? [fenceLine] : [];
        length = 0;
      }
    }
  }
  const remainder = partialLine.join("");
  if (length || remainder) yield [...lines, remainder].join("\n");
}

export function renderSection(source: string) {
  return DOMPurify.sanitize(marked.parse(source, { async: false }), {
    ALLOWED_TAGS: ["p", "strong", "b", "em", "i", "del", "code", "pre", "blockquote", "ol", "ul", "li", "hr", "br", "table", "thead", "tbody", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "a"],
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
}

const inlineTags = new Set(["STRONG", "B", "EM", "I", "DEL", "CODE", "A"]);

function isText(node: Node): node is Text {
  return node.nodeType === 3;
}

export function sectionText(root: Node) {
  const nodes: { node: Text; start: number }[] = [];
  const parts: string[] = [];
  let length = 0;
  function visit(parent: Node) {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (isText(child)) {
        nodes.push({ node: child, start: length });
        parts.push(child.textContent ?? "");
        length += child.textContent?.length ?? 0;
      } else if (child.nodeType === 1) {
        const block = !inlineTags.has(child.nodeName);
        if (block) { parts.push("\u0000"); length++; }
        visit(child);
        if (block) { parts.push("\u0000"); length++; }
      }
    }
  }
  visit(root);
  return { text: parts.join(""), nodes };
}

export function countSectionMatches(text: string, pattern: RegExp) {
  let count = 0;
  while (pattern.exec(text)) count++;
  return count;
}

export function sectionMatches(text: string, query: string) {
  const offsets: number[] = [];
  if (query) {
    for (const match of text.matchAll(literalFindPattern(query))) offsets.push(match.index);
  }
  return Int32Array.from(offsets);
}

export function revealSectionMatch(root: HTMLElement, nodes: ReturnType<typeof sectionText>["nodes"], offset: number, length: number) {
  function nodeAt(position: number) {
    let low = 0;
    let high = nodes.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (nodes[mid]!.start <= position) low = mid + 1;
      else high = mid;
    }
    return nodes[low - 1]!;
  }
  const first = nodeAt(offset);
  const last = nodeAt(offset + length - 1);
  const range = document.createRange();
  range.setStart(first.node, offset - first.start);
  range.setEnd(last.node, offset + length - last.start);
  const bounds = range.getBoundingClientRect();
  const viewport = root.getBoundingClientRect();
  root.scrollTop += bounds.top - viewport.top - root.clientHeight / 2;
  if (bounds.left < viewport.left || bounds.left > viewport.right) {
    root.scrollLeft += bounds.left - viewport.left - root.clientWidth / 2;
  }
  return range;
}
