
import { SearchQuery, searchTokens, searchTokenMatches } from '@solus/contracts/search-query';

export type TextRun = { text: string; hit: boolean };

export function highlightRuns(text: string, query: string): TextRun[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [{ text, hit: false }];
  const runs: TextRun[] = [];
  const haystack = text.toLowerCase();
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    if (at > from) runs.push({ text: text.slice(from, at), hit: false });
    runs.push({ text: text.slice(at, at + needle.length), hit: true });
    from = at + needle.length;
  }
  if (from < text.length) runs.push({ text: text.slice(from), hit: false });
  return runs.length ? runs : [{ text, hit: false }];
}

export function highlightWordRuns(text: string, query: string): TextRun[] {
  const search = new SearchQuery(query);
  const { words } = search;
  if (!words.length) return [{ text, hit: false }];
  const runs: TextRun[] = [];
  let from = 0;
  if (search.exactPhrase) {
    for (const { start, end } of search.hits(text)) {
      if (start > from) runs.push({ text: text.slice(from, start), hit: false });
      runs.push({ text: text.slice(start, end), hit: true });
      from = end;
    }
    if (from < text.length) runs.push({ text: text.slice(from), hit: false });
    return runs.length ? runs : [{ text, hit: false }];
  }
  for (const token of searchTokens(text)) {
    const word = words.filter(word => searchTokenMatches(token.text, word)).sort((a, b) => b.length - a.length)[0];
    if (!word) continue;
    const end = Math.min(token.end, token.start + word.length);
    if (token.start > from) runs.push({ text: text.slice(from, token.start), hit: false });
    runs.push({ text: text.slice(token.start, end), hit: true });
    from = end;
  }
  if (from < text.length) runs.push({ text: text.slice(from), hit: false });
  return runs.length ? runs : [{ text, hit: false }];
}
