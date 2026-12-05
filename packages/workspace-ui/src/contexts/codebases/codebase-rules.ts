import type { Codebase } from '@solus/contracts/codebases'
import type { Place } from '@solus/contracts/types'

interface CodebaseRules {
  isContainerRoot: (folder: Place) => boolean
  codebaseOf: (codebaseId: string) => Codebase | undefined
}

let provided: CodebaseRules | null = null

export function provideCodebaseRules(rules: CodebaseRules): void {
  provided = rules
}

export function isContainerRootOnClient(folder: Place): boolean {
  return provided ? provided.isContainerRoot(folder) : false
}

export function codebaseOnClient(codebaseId: string): Codebase | undefined {
  return provided?.codebaseOf(codebaseId)
}
