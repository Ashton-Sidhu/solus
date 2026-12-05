export function labelChipColor(color: string): string {
  const trimmed = color.trim()
  if (!trimmed) return 'var(--muted-foreground)'
  return /^[0-9a-f]{3,8}$/i.test(trimmed) ? `#${trimmed}` : trimmed
}

export function labelTint(color: string | undefined): string {
  return color === undefined ? 'var(--solus-accent)' : labelChipColor(color)
}
