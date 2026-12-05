let collator: Intl.Collator | null = null

export function compareFileNames(left: string, right: string): number {
  collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  return collator.compare(left, right)
}
