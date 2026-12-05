export type PrStatusKey = 'review' | 'open' | 'draft' | 'merged' | 'closed'

const TONES = {
  review: 'var(--review)',
  open: 'var(--success)',
  draft: null,
  merged: 'var(--review)',
  closed: 'var(--failure)',
} satisfies Record<PrStatusKey, string | null>

function isPrStatusKey(key: string): key is PrStatusKey {
  return key in TONES
}

export interface PrStatusPillColors {
  background: string
  color: string
}

export function statusDotColor(key: string): string {
  const tone = isPrStatusKey(key) ? TONES[key] : undefined
  if (tone === undefined || tone === null) return 'var(--idle)'
  return `color-mix(in oklch, ${tone} 78%, transparent)`
}

export function statusPillColors(key: string): PrStatusPillColors {
  const tone = isPrStatusKey(key) ? TONES[key] : undefined
  if (tone === undefined || tone === null) {
    return { background: 'var(--wash-3)', color: 'var(--muted-foreground)' }
  }
  return {
    background: `color-mix(in oklch, ${tone} 14%, transparent)`,
    color: `color-mix(in oklch, ${tone} 58%, var(--foreground))`,
  }
}

const LABELS = {
  review: 'Awaiting your review',
  open: 'Open',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
} satisfies Record<PrStatusKey, string>

export function statusLabel(key: string): string {
  return isPrStatusKey(key) ? LABELS[key] : 'Open'
}
