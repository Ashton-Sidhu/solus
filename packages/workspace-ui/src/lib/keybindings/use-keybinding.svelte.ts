import { getKeybindingsContext, type KeybindingsContext } from './dispatcher.svelte'
import { getOwnerWindow } from '../owner-window'
import type { BindingId } from './manifest'
import type { BindingOverrides } from './editing'
import type { Handler, RegisterOptions, Scope } from './types'

export function useKeybinding(
  id: BindingId | (() => BindingId),
  handler: Handler,
  opts: RegisterOptions = {},
): void {
  const ctx = getKeybindingsContext()
  const getId = id instanceof Function ? id : () => id
  $effect(() => {
    return ctx.register(getId(), handler, opts)
  })
}

export function useScope(
  scope: Scope | (() => Scope),
  opts: { exclusive?: boolean; active?: () => boolean; pre?: boolean } = {},
): void {
  const ctx = getKeybindingsContext()
  const getScope = scope instanceof Function ? scope : () => scope
  const register = () => {
    if (opts.active && !opts.active()) return
    return ctx.pushScope(getScope(), opts.exclusive)
  }
  if (opts.pre) {
    $effect.pre(register)
  } else {
    $effect(register)
  }
}

export function installGlobalDispatcher(
  ctx: KeybindingsContext,
  getOverrides: () => BindingOverrides,
  baseScopes: readonly Scope[] = ['global', 'conversation'],
): void {
  const ownerDocument = getOwnerWindow().document
  for (const scope of baseScopes) useScope(scope)
  $effect(() => {
    ctx.setOverrides(getOverrides())
  })
  $effect(() => {
    const dispatch = (e: KeyboardEvent) => ctx.dispatch(e)
    ownerDocument.addEventListener('keydown', dispatch)
    return () => ownerDocument.removeEventListener('keydown', dispatch)
  })
}
