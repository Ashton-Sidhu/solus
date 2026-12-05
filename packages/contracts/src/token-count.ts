export function formatTokens(n: number): string {
  if (Math.round(n) < 1000) return String(Math.round(n))
  const k = compactFigure(n / 1000)
  if (k < 1000) return `${k}K`
  return `${compactFigure(n / 1_000_000)}M`
}

function compactFigure(value: number): number {
  return value >= 100 ? Math.round(value) : Math.round(value * 10) / 10
}
