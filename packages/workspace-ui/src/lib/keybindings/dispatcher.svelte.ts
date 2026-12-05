import { createAppContext } from '../../contexts/app/create-app-context'
import { KEYBINDINGS, type BindingId } from './manifest'
import { comboFromEvent, comboIsTextInput, eventMatches, isMac } from './match'
import { effectiveCombo, type BindingOverrides } from './editing'
import type { BindingDef, Handler, RegisterOptions, Scope } from './types'
import { track } from '../analytics'
import { isImeKey } from '../ime'

type ScopeEntry = { scope: Scope; exclusive: boolean }
type HandlerEntry = { handler: Handler; opts: RegisterOptions }



const BINDINGS_BY_SCOPE = new Map<Scope, Array<[BindingId, BindingDef]>>()
for (const [id, def] of Object.entries(KEYBINDINGS) as Array<[BindingId, BindingDef]>) {
  let arr = BINDINGS_BY_SCOPE.get(def.scope)
  if (!arr) {
    arr = []
    BINDINGS_BY_SCOPE.set(def.scope, arr)
  }
  arr.push([id, def])
}


const MAC_DEAD_KEY_CODES = new Set(['KeyE', 'KeyI', 'KeyU', 'KeyN', 'Backquote'])

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const el = target
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.isContentEditable === true
  )
}

function isInModalDialog(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('dialog:modal') !== null
}

export class KeybindingsContext {
  private scopeStack: ScopeEntry[] = []
  private handlers = new Map<BindingId, Set<HandlerEntry>>()
  overrides: BindingOverrides = {}

  setOverrides(overrides: BindingOverrides): void {
    this.overrides = overrides
  }

  activeScopes(): Scope[] {
    const seen = new Set<Scope>()
    const result: Scope[] = []
    for (let i = this.scopeStack.length - 1; i >= 0; i--) {
      const s = this.scopeStack[i].scope
      if (!seen.has(s)) { seen.add(s); result.push(s) }
    }
    return result
  }

  pushScope(scope: Scope, exclusive = false): () => void {
    const entry: ScopeEntry = { scope, exclusive }
    this.scopeStack.push(entry)
    return () => {
      const idx = this.scopeStack.lastIndexOf(entry)
      if (idx !== -1) this.scopeStack.splice(idx, 1)
    }
  }

  register(id: BindingId, handler: Handler, opts: RegisterOptions = {}): () => void {
    let set = this.handlers.get(id)
    if (!set) { set = new Set(); this.handlers.set(id, set) }
    const entry: HandlerEntry = { handler, opts }
    set.add(entry)
    return () => {
      this.handlers.get(id)?.delete(entry)
    }
  }

  runAction(id: BindingId): void {
    void this.enabledHandler(id)?.()
  }

  private enabledHandler(id: BindingId): Handler | undefined {
    const entries = this.handlers.get(id)
    if (!entries) return undefined
    for (const { handler, opts } of entries) {
      if (opts.enabled?.() !== false) return handler
    }
    return undefined
  }

  dispatch(e: KeyboardEvent): void {
    if (isImeKey(e)) return

    const eventCombo = comboFromEvent(e)
    const swallowsTyping =
      isEditableTarget(e.target) &&
      eventCombo !== null &&
      comboIsTextInput(eventCombo)
    if (swallowsTyping) return

    const exclusiveIdx = isInModalDialog(e.target)
      ? this.scopeStack.length
      : this.scopeStack.findLastIndex((s) => s.exclusive)
    const start = this.scopeStack.length - 1
    const end = exclusiveIdx !== -1 ? exclusiveIdx : 0

    for (let i = start; i >= end; i--) {
      const { scope } = this.scopeStack[i]
      const bindings = BINDINGS_BY_SCOPE.get(scope)
      if (!bindings) continue
      if (this.scan(e, scope, bindings, false)) return
    }
    if (exclusiveIdx === -1) return
    for (let i = exclusiveIdx - 1; i >= 0; i--) {
      const { scope } = this.scopeStack[i]
      const bindings = BINDINGS_BY_SCOPE.get(scope)
      if (!bindings) continue
      if (this.scan(e, scope, bindings, true)) return
    }
  }

  private scan(
    e: KeyboardEvent,
    scope: Scope,
    bindings: Array<[BindingId, BindingDef]>,
    reservedOnly: boolean,
  ): boolean {
    for (const [id, def] of bindings) {
      if (reservedOnly && !def.reserved) continue
      const override = this.overrides[id]
      const combo = effectiveCombo(id, this.overrides)
      const matched =
        (combo !== null && eventMatches(e, combo)) ||
        (override !== null && (def.aliases?.some((a) => eventMatches(e, a)) ?? false))
      if (!matched) continue
      if (e.repeat && !def.repeatable) return true
      const handler = this.enabledHandler(id)
      if (!handler) continue
      e.preventDefault()
      if (isMac && e.altKey && combo !== null && MAC_DEAD_KEY_CODES.has(combo.code)) {
        console.warn(
          `[keybindings] "${id}" is bound to ⌥${combo.code} — a macOS dead key. ` +
            `Its accent character may leak into the input. Rebind to a non-dead key.`,
        )
      }
      track('keybinding_used', {
        binding_id: id,
        scope,
        overridden: this.overrides[id] !== undefined,
      })
      void handler()
      return true
    }
    return false
  }
}

export const [getKeybindingsContext, setKeybindingsContext] =
  createAppContext<KeybindingsContext>('keybindings')
