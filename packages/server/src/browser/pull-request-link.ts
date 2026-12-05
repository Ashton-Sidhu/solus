export function pullRequestNumber(url: string): number | null {
  const match = /\/pull\/(\d+)(?:\D|$)/.exec(url)
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}
