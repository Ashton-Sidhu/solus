import { getContext, setContext } from 'svelte'

interface Disclosure {
  expanded: boolean
  openedByUser: boolean | null
  showAllRows: boolean
  pickedId: string | null
  draft: string
  isWide: boolean
}

const contextKey = Symbol('transcript-disclosure')

export class TranscriptDisclosure {
  private entries = new Map<string, Disclosure>()

  forKey(key: string): Disclosure {
    let value = this.entries.get(key)
    if (!value) {
      const created: Disclosure = $state({ expanded: false, openedByUser: null, showAllRows: false, pickedId: null, draft: '', isWide: false })
      value = created
      this.entries.set(key, value)
    }
    return value
  }
}

export function provideTranscriptDisclosure(disclosure = new TranscriptDisclosure()): void {
  setContext(contextKey, disclosure)
}

export function getTranscriptDisclosure(): TranscriptDisclosure {
  return getContext<TranscriptDisclosure | undefined>(contextKey) ?? new TranscriptDisclosure()
}
