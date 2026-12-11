export const PASTED_TEXT_ATTACHMENT_THRESHOLD_BYTES = 32 * 1024

export const PASTED_TEXT_ATTACHMENT_THRESHOLD_LINE_BREAKS = 100





export function replaceTextSelection(input: {
  readonly value: string
  readonly selection: { readonly start: number; readonly end: number }
  readonly text: string
}): { readonly value: string; readonly cursor: number } {
  const start = Math.max(0, Math.min(input.value.length, input.selection.start))
  const end = Math.max(start, Math.min(input.value.length, input.selection.end))
  return {
    value: `${input.value.slice(0, start)}${input.text}${input.value.slice(end)}`,
    cursor: start + input.text.length,
  }
}
