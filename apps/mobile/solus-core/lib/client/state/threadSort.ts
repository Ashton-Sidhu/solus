import { LEADING_ORDER_TIER, pinOrderKeyBetween, generateSpreadPinOrderKeys } from '../../shared/pinOrderKey'


export function planPinnedReorder(input: {
  readonly orderedIds: readonly string[]
  readonly keysById: ReadonlyMap<string, string | null | undefined>
  readonly movedId: string
}): ReadonlyArray<{ readonly id: string; readonly orderKey: string }> {
  const { orderedIds, keysById, movedId } = input
  const visibleIds = new Set(orderedIds)
  const reservedKeys = new Set(
    [...keysById].flatMap(([id, key]) => (!visibleIds.has(id) && key != null ? [key] : [])),
  )
  const movedIndex = orderedIds.indexOf(movedId)
  if (movedIndex === -1) return []
  const beforeId = movedIndex > 0 ? orderedIds[movedIndex - 1] : null
  const afterId = movedIndex < orderedIds.length - 1 ? orderedIds[movedIndex + 1] : null
  const beforeKey = beforeId != null ? (keysById.get(beforeId) ?? null) : null
  const afterKey = afterId != null ? (keysById.get(afterId) ?? null) : null
  const beforeUsable = beforeId === null || beforeKey != null
  const afterUsable = afterId === null || afterKey != null
  if (beforeUsable && afterUsable) {
    let key = pinOrderKeyBetween(beforeKey, afterKey)
    while (key !== null && reservedKeys.has(key)) key = pinOrderKeyBetween(key, afterKey)
    if (key !== null) return [{ id: movedId, orderKey: key }]
  }
  const keys = generateSpreadPinOrderKeys(orderedIds.length + reservedKeys.size)
    .filter((key) => !reservedKeys.has(key))
    .slice(0, orderedIds.length)
  return orderedIds.flatMap((id, index) => {
    const key = keys[index]!
    return keysById.get(id) === key ? [] : [{ id, orderKey: key }]
  })
}

const IMPLIED_KEY_WIDTH = 10

const IMPLIED_KEY_MAX_MS = 26 ** IMPLIED_KEY_WIDTH - 1

export function activeSortKey(placement: {
  readonly createdAt: number
  readonly activeOrderKey: string | null
}): string {
  if (placement.activeOrderKey !== null) return placement.activeOrderKey
  let value = IMPLIED_KEY_MAX_MS - Math.min(Math.max(placement.createdAt, 0), IMPLIED_KEY_MAX_MS)
  let digits = ''
  for (let index = 0; index < IMPLIED_KEY_WIDTH; index += 1) {
    digits = String.fromCharCode(97 + (value % 26)) + digits
    value = Math.floor(value / 26)
  }
  return `${LEADING_ORDER_TIER}${digits}n`
}
