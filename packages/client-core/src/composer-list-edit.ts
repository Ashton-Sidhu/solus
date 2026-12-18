const item = /^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+|$)/;

function lineStart(text: string, position: number) {
  return position === 0 ? 0 : text.lastIndexOf("\n", position - 1) + 1;
}

export function startsOnListItem(text: string, position: number) {
  const from = lineStart(text, position);
  const end = text.indexOf("\n", from);
  return item.test(text.slice(from, end < 0 ? text.length : end));
}

export function listEdit(text: string, start: number, end: number, outdent: boolean) {
  if (start < 0 || start > end || end > text.length || !startsOnListItem(text, start)) return null;
  const first = lineStart(text, start);
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const parents: { indent: number; width: number; shift?: number }[] = [];
  const numbering: { indent: number; number: number | null; delimiter: string }[] = [];
  const affected = new Set<number>();
  const changes: { from: number; remove: number; insert: string }[] = [];
  let fence = "";
  for (let from = 0; from <= text.length;) {
    const newline = text.indexOf("\n", from);
    const line = text.slice(from, newline < 0 ? text.length : newline);
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker && marker.startsWith(fence) && !line.trim().slice(marker.length)) fence = "";
    const match = !fence && item.exec(line);
    if (match) {
      const indent = match[1]!.length;
      const bullet = match[2]!;
      while (parents.length && parents.at(-1)!.indent > indent) parents.pop();
      const sibling = parents.at(-1)?.indent === indent ? parents.pop() : undefined;
      const parent = parents.at(-1);
      const width = bullet.length + 1;
      let shift: number | undefined;
      if (from >= first && from <= last) {
        shift = parent?.shift ?? (outdent
          ? (parent?.indent ?? Math.max(0, indent - width)) - indent
          : sibling?.width ?? width);
        if (shift) {
          changes.push({ from, remove: Math.max(0, -shift), insert: " ".repeat(Math.max(0, shift)) });
          affected.add(indent);
          affected.add(indent + shift);
        }
      }
      parents.push({ indent, width, shift });
      const depth = indent + (shift ?? 0);
      while (numbering.length && numbering.at(-1)!.indent > depth) numbering.pop();
      const previous = numbering.at(-1)?.indent === depth ? numbering.pop() : undefined;
      const delimiter = bullet.slice(-1);
      let number = bullet.length > 1 ? Number(bullet.slice(0, -1)) : null;
      if (number !== null && affected.has(depth)) {
        const next = previous?.delimiter === delimiter && previous.number !== null
          ? previous.number + 1 : shift ? 1 : number;
        if (next !== number) {
          changes.push({ from: from + indent, remove: bullet.length - 1, insert: String(next) });
          number = next;
        }
      }
      numbering.push({ indent: depth, number, delimiter });
    } else if (line.trim() && !/^\s/.test(line)) {
      if (from > last) break;
      parents.length = numbering.length = 0;
      affected.clear();
    }
    if (newline < 0) break;
    from = newline + 1;
  }
  if (!changes.length) return null;
  let cursor = 0;
  let result = "";
  let mappedStart = start;
  let mappedEnd = end;
  for (const { from, remove, insert } of changes) {
    result += text.slice(cursor, from) + insert;
    cursor = from + remove;
    if (start > from || (start === from && !remove)) mappedStart += insert.length - Math.min(remove, start - from);
    if (end > from || (start === end && end === from && !remove)) mappedEnd += insert.length - Math.min(remove, end - from);
  }
  return { text: result + text.slice(cursor), start: mappedStart, end: mappedEnd, changes };
}
