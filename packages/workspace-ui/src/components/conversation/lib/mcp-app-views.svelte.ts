import type { McpAppPermission } from '@solus/contracts/mcp-apps'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'

const NO_PERMISSIONS: McpAppPermission[] = []

class McpAppFields {
  readonly closed = new SvelteSet<string>()
  readonly heights = new SvelteMap<string, number>()
  readonly contexts = new SvelteMap<string, string>()
  readonly permissions = new SvelteMap<string, McpAppPermission[]>()
  pip = $state<{ appKey: string; turnKey: string } | null>(null)
  pipSide = $state<'end' | 'start'>('end')
}

export class McpAppView {
  readonly #fields: McpAppFields
  readonly #appKey: string

  constructor(fields: McpAppFields, appKey: string) {
    this.#fields = fields
    this.#appKey = appKey
  }

  get isClosed() {
    return this.#fields.closed.has(this.#appKey)
  }

  get height() {
    return this.#fields.heights.get(this.#appKey)
  }

  get modelContext() {
    return this.#fields.contexts.get(this.#appKey)
  }

  get permissions(): McpAppPermission[] {
    return this.#fields.permissions.get(this.#appKey) ?? NO_PERMISSIONS
  }

  get isPip() {
    return this.#fields.pip?.appKey === this.#appKey
  }

  get pipSide() {
    return this.#fields.pipSide
  }

  close(): void {
    this.#fields.closed.add(this.#appKey)
  }

  show(): void {
    this.#fields.closed.delete(this.#appKey)
  }

  setHeight(height: number): void {
    this.#fields.heights.set(this.#appKey, height)
  }

  setModelContext(text: string): void {
    if (text) this.#fields.contexts.set(this.#appKey, text)
    else this.#fields.contexts.delete(this.#appKey)
  }

  grant(permissions: readonly McpAppPermission[]): void {
    this.#fields.permissions.set(this.#appKey, [...this.permissions, ...permissions])
  }

  showPip(turnKey: string): void {
    this.#fields.pip = { appKey: this.#appKey, turnKey }
  }

  returnPip(): void {
    if (this.isPip) this.#fields.pip = null
  }

  movePip(): void {
    this.#fields.pipSide = this.#fields.pipSide === 'end' ? 'start' : 'end'
  }
}

export class McpAppViews {
  readonly #fields = new McpAppFields()
  readonly #views = new Map<string, McpAppView>()

  view(appKey: string): McpAppView {
    let view = this.#views.get(appKey)
    if (!view) {
      view = new McpAppView(this.#fields, appKey)
      this.#views.set(appKey, view)
    }
    return view
  }

  get pipTurnKey() {
    return this.#fields.pip?.turnKey ?? null
  }

  adopt(fromKey: string, toKey: string): void {
    const { closed, heights, contexts, permissions } = this.#fields
    if (closed.delete(fromKey)) closed.add(toKey)
    moveEntry(heights, fromKey, toKey)
    moveEntry(contexts, fromKey, toKey)
    moveEntry(permissions, fromKey, toKey)
    if (this.#fields.pip?.appKey === fromKey) this.#fields.pip.appKey = toKey
  }
}

function moveEntry<T>(map: SvelteMap<string, T>, fromKey: string, toKey: string): void {
  const value = map.get(fromKey)
  if (value === undefined) return
  map.delete(fromKey)
  map.set(toKey, value)
}
