import type { CodebaseNaming } from '@solus/contracts/codebases'

export const CODEBASE_NAMING_OPTIONS: ReadonlyArray<{ value: CodebaseNaming; label: string; description: string }> = [
  { value: 'generated', label: 'Generated name', description: 'A small model gives each project that Solus forms a short name.' },
  { value: 'folders', label: 'From the folder names', description: 'Each project that Solus forms gets a name from its folder names. No model is used.' },
]
