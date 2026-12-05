import { getContext, setContext } from 'svelte'

const UNDER_STRIP = Symbol('under-companion-strip')

export function setUnderStrip(read: () => boolean): void {
  setContext(UNDER_STRIP, read)
}

export function underStrip(): () => boolean {
  return getContext<(() => boolean) | undefined>(UNDER_STRIP) ?? (() => false)
}
