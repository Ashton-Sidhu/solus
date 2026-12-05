import { createContext } from 'svelte'

type ContextPair<T> = ReturnType<typeof createContext<T>>

declare global {
  var __solusSvelteContexts: Map<string, ContextPair<never>> | undefined
}


const registry = globalThis.__solusSvelteContexts ??= new Map()

export function createAppContext<T>(name: string): ContextPair<T> {
  const existing = registry.get(name)
  if (existing) {
    return existing as ContextPair<T>
  }

  const context = createContext<T>()
  registry.set(name, context as ContextPair<never>)
  return context
}
