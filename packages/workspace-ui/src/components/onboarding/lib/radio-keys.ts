import { tick } from 'svelte'

/**
 * Arrow keys in a radio group choose the next or previous option, as a native
 * radio group does. When nothing in `options` is chosen yet, ArrowDown/Right
 * picks the first option and ArrowUp/Left picks the last.
 */
export function radioArrowKey<T>(key: string, options: readonly T[], current: T | null): T | null {
  const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 0
  if (step === 0 || options.length === 0) return null
  const index = current === null ? -1 : options.indexOf(current)
  if (index === -1) return step > 0 ? options[0] : options[options.length - 1]
  return options[(index + step + options.length) % options.length] ?? null
}

/** Handles arrow-key navigation in an ARIA radiogroup and moves focus to the newly checked radio. */
export async function handleRadioGroupKeydown<T>(
  event: KeyboardEvent,
  options: readonly T[],
  current: T | null,
  choose: (next: T) => void,
  group: HTMLElement | null,
): Promise<void> {
  const next = radioArrowKey(event.key, options, current)
  if (next === null) return
  event.preventDefault()
  choose(next)
  await tick()
  group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
}
