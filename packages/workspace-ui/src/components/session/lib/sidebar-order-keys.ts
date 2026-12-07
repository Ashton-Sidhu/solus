const DIGITS = 'abcdefghijklmnopqrstuvwxyz'
const LEADING_TIER = '0'
const IMPLIED_WIDTH = 10
const IMPLIED_MAX_MS = DIGITS.length ** IMPLIED_WIDTH - 1

export type SidebarOrderSection = 'pinned' | 'sessions'

export type SidebarRowDestination = { targetKey: string; placement: 'before' | 'after' }

export interface OrderAssignment {
  id: string
  orderKey: string
}

function isOrderKey(key: string): boolean {
  const digits = key.startsWith(LEADING_TIER) ? key.slice(LEADING_TIER.length) : key
  if (digits.length === 0) return false
  for (const char of digits) if (!DIGITS.includes(char)) return false
  return digits.at(-1) !== DIGITS[0]
}

function midpoint(a: string, b: string): string {
  if (b !== '') {
    let shared = 0
    while ((a.charAt(shared) || DIGITS[0]) === b.charAt(shared)) shared += 1
    if (shared > 0) return b.slice(0, shared) + midpoint(a.slice(shared), b.slice(shared))
  }
  const low = a === '' ? 0 : DIGITS.indexOf(a.charAt(0))
  const high = b === '' ? DIGITS.length : DIGITS.indexOf(b.charAt(0))
  if (high - low > 1) return DIGITS.charAt(Math.round((low + high) / 2))
  if (b.length > 1) return b.charAt(0)
  return DIGITS.charAt(low) + midpoint(a.slice(1), '')
}

export function orderKeyBetween(before: string | null, after: string | null): string | null {
  const a = before ?? ''
  const b = after ?? ''
  if ((a !== '' && !isOrderKey(a)) || (b !== '' && !isOrderKey(b))) return null
  if (b !== '' && a >= b) return null
  if (b.startsWith(LEADING_TIER)) return LEADING_TIER + midpoint(a.slice(LEADING_TIER.length), b.slice(LEADING_TIER.length))
  if (a.startsWith(LEADING_TIER)) return LEADING_TIER + midpoint(a.slice(LEADING_TIER.length), '')
  return midpoint(a, b)
}

export function spreadOrderKeys(count: number): string[] {
  let width = 2
  let space = DIGITS.length ** width
  while (space <= (count + 1) * 2) {
    width += 1
    space *= DIGITS.length
  }
  const step = space / (count + 1)
  return Array.from({ length: count }, (_, index) => {
    let value = Math.round(step * (index + 1))
    if (value % DIGITS.length === 0) value += 1
    let key = ''
    for (let digit = 0; digit < width; digit += 1) {
      key = DIGITS.charAt(value % DIGITS.length) + key
      value = Math.floor(value / DIGITS.length)
    }
    return key
  })
}

export function impliedOrderKey(at: number): string {
  let value = IMPLIED_MAX_MS - Math.min(Math.max(at, 0), IMPLIED_MAX_MS)
  let digits = ''
  for (let index = 0; index < IMPLIED_WIDTH; index += 1) {
    digits = DIGITS.charAt(value % DIGITS.length) + digits
    value = Math.floor(value / DIGITS.length)
  }
  return `${LEADING_TIER}${digits}n`
}

export function compareOrderKeys(left: string | null, right: string | null): number {
  if (left === right) return 0
  if (left === null) return 1
  if (right === null) return -1
  return left < right ? -1 : 1
}

export function adjacentDestination(
  orderedKeys: readonly string[],
  movedKey: string,
  direction: 'up' | 'down',
): SidebarRowDestination | null {
  const index = orderedKeys.indexOf(movedKey)
  const targetKey = index < 0 ? undefined : orderedKeys[index + (direction === 'up' ? -1 : 1)]
  return targetKey === undefined ? null : { targetKey, placement: direction === 'up' ? 'before' : 'after' }
}

export function planRowOrder(input: {
  orderedIds: readonly string[]
  movedId: string
  target: { id: string; placement: 'before' | 'after' }
  keyOf: (id: string) => string | null
  topKey?: string | undefined
}): OrderAssignment[] | null {
  const { orderedIds, movedId, target, keyOf, topKey } = input
  const from = orderedIds.indexOf(movedId)
  const rest = orderedIds.filter((id) => id !== movedId)
  const targetIndex = rest.indexOf(target.id)
  if (from < 0 || targetIndex < 0) return null
  const to = targetIndex + (target.placement === 'after' ? 1 : 0)
  if (to === from) return null
  const next = [...rest.slice(0, to), movedId, ...rest.slice(to)]
  const beforeId = to > 0 ? next[to - 1] : null
  const afterId = to < next.length - 1 ? next[to + 1] : null
  const beforeKey = beforeId === null ? null : keyOf(beforeId)
  const afterKey = afterId === null ? null : keyOf(afterId)
  if ((beforeId === null || beforeKey !== null) && (afterId === null || afterKey !== null)) {
    const lower = beforeId === null && topKey && (afterKey === null || topKey < afterKey) ? topKey : beforeKey
    const orderKey = orderKeyBetween(lower, afterKey)
    if (orderKey !== null) return [{ id: movedId, orderKey }]
  }
  const keys = spreadOrderKeys(next.length)
  return next.flatMap((id, index) => (keyOf(id) === keys[index] ? [] : [{ id, orderKey: keys[index] }]))
}
