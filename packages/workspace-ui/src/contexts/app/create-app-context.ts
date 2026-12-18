import { createContext } from 'svelte'

type ContextPair<T> = ReturnType<typeof createContext<T>>

declare global {
  var __solusSvelteContexts: Map<string, ContextPair<never>> | undefined
}


const registry = globalThis.__solusSvelteContexts ??= new Map()

export function createAppContext<T>(name: string): ContextPair<T> {
  let context = registry.get(name)
  if (!context) {
    context = createContext<never>()
    registry.set(name, context)
  }
  return context as ContextPair<T>
}
