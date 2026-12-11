import type { Processor } from 'unified'
import { UNFINISHED_DRIVE_PATH } from './markdownLinks'

interface EscapeCompileContext {
  readonly stack: ReadonlyArray<{
    readonly type: string
    children?: Array<{ type: string; value?: string }>
  }>
}

const WHITESPACE = /\s/g

const wordScans = new WeakMap<object, { scannedTo: number; wordStart: number }>()

function keepWindowsPathEscape(this: EscapeCompileContext) {
  const text = this.stack.at(-1)?.children?.at(-1)
  if (text?.type !== 'text' || text.value === undefined) return
  let scan = wordScans.get(text)
  if (!scan) wordScans.set(text, (scan = { scannedTo: 0, wordStart: 0 }))
  WHITESPACE.lastIndex = scan.scannedTo
  while (WHITESPACE.exec(text.value)) scan.wordStart = WHITESPACE.lastIndex
  const end = text.value.length - 1
  if (UNFINISHED_DRIVE_PATH.test(text.value.slice(scan.wordStart, end))) {
    text.value = `${text.value.slice(0, end)}\\${text.value.slice(end)}`
  }
  scan.scannedTo = text.value.length
}

function keepWindowsProsePathEscape(this: EscapeCompileContext) {
  if (this.stack.at(-1)?.type !== 'fragment') keepWindowsPathEscape.call(this)
}

export function remarkKeepWindowsProsePaths(this: Processor) {
  (this.data().fromMarkdownExtensions ??= []).push({
    exit: { characterEscape: keepWindowsProsePathEscape },
  })
}
