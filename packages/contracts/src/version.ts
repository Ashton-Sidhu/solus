
export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/, '')
}

function numericParts(version: string): number[] {
  return normalizeVersion(version).split('.').map((part) => Number.parseInt(part, 10) || 0)
}

export function compareVersions(a: string, b: string): number {
  const left = numericParts(a)
  const right = numericParts(b)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export function isOlderVersion(candidate: string, reference: string): boolean {
  return compareVersions(candidate, reference) < 0
}
