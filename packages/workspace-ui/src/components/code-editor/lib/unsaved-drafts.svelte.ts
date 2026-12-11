import { SvelteMap } from 'svelte/reactivity'

interface UnsavedDraft<Draft> {
  label: string
  draft: Draft
}

export class UnsavedDrafts<Draft> {
  private readonly entries = new SvelteMap<string, UnsavedDraft<Draft>>()

  draftOf(key: string): Draft | undefined {
    return this.entries.get(key)?.draft
  }

  keep(key: string, label: string, draft: Draft): void {
    this.entries.set(key, { label, draft })
  }

  drop(key: string): void {
    this.entries.delete(key)
  }

  labelsUnder(prefix: string): string[] {
    return [...this.entries].filter(([key]) => key.startsWith(prefix)).map(([, entry]) => entry.label)
  }

  dropUnder(prefix: string): void {
    for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.entries.delete(key)
  }
}

export const unsavedText = new UnsavedDrafts<string>()
