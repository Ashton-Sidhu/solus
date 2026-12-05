export function bylineContent(words: number): string {
  if (words <= 0) return "none";
  const minutes = Math.max(1, Math.round(words / 200));
  return `"${words.toLocaleString()} words · ${minutes} min read"`;
}
