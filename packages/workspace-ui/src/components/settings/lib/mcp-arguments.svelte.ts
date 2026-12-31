import { splitCommandLine } from '@solus/contracts/integrations/command-line'

export interface ArgumentRow {
  readonly id: number
  readonly keepsEmpty: boolean
  isValue: boolean
  text: string
}

export interface ArgumentLine {
  readonly id: number
  readonly number: number
  readonly first: ArgumentRow
  readonly value: ArgumentRow | null
}

const NAMED_FLAG = /^--[^\s=]+$/
const ANY_FLAG = /^-(?!\d)./
// npx takes no value after --yes. The word after it is the package.
const LONE_FLAGS = new Set(['--yes'])

let nextRowId = 0

function newRow(text: string, isValue: boolean, keepsEmpty = false): ArgumentRow {
  nextRowId += 1
  return { id: nextRowId, keepsEmpty, isValue, text }
}

function takesValue(flag: string, value = ''): boolean {
  return NAMED_FLAG.test(flag) && !LONE_FLAGS.has(flag) && !ANY_FLAG.test(value)
}

function rowsOf(args: readonly string[]): ArgumentRow[] {
  const rows: ArgumentRow[] = []
  for (const arg of args) {
    const before = rows.at(-1)
    rows.push(newRow(arg, !!before && !before.isValue && takesValue(before.text, arg), arg === ''))
  }
  return rows
}

// Which value belongs to which flag is a guess for the eye only. It is made when rows arrive, never while
// a person types, so a row does not move under the cursor. The saved arguments are always the rows in order.
export class McpArguments {
  rows = $state<ArgumentRow[]>([])

  constructor(saved: readonly string[] = []) {
    this.rows = rowsOf(saved)
  }

  // An empty argument is real only when it came so. A row left empty in the form is not an argument.
  readonly values = $derived(this.rows.filter((row) => row.text !== '' || row.keepsEmpty).map((row) => row.text))

  readonly lines = $derived.by(() => {
    const lines: ArgumentLine[] = []
    for (const [index, row] of this.rows.entries()) {
      if (row.isValue) continue
      const next = this.rows[index + 1]
      lines.push({ id: row.id, number: index + 1, first: row, value: next?.isValue ? next : null })
    }
    return lines
  })

  replace(args: readonly string[]): void {
    this.rows = rowsOf(args)
  }

  add(): number {
    return this.insert(this.rows.length, '', false)
  }

  rowAfter(id: number): number {
    const index = this.indexOf(id)
    const row = this.rows[index]
    const next = this.rows[index + 1]
    if (next?.isValue) return next.id
    if (row.isValue && row.text === '' && !row.keepsEmpty) {
      row.isValue = false
      return id
    }
    return this.insert(index + 1, '', !row.isValue && takesValue(row.text))
  }

  remove(id: number): number | null {
    const index = this.indexOf(id)
    if (index < 0) return null
    const [removed] = this.rows.splice(index, 1)
    if (!removed.isValue && this.rows[index]?.isValue) this.rows[index].isValue = false
    return (this.rows[index - 1] ?? this.rows[index])?.id ?? null
  }

  removeLine(id: number): number | null {
    const at = this.lines.findIndex((line) => line.id === id)
    if (at < 0) return null
    this.rows.splice(this.indexOf(id), this.lines[at].value ? 2 : 1)
    return this.lines[Math.min(at, this.lines.length - 1)]?.id ?? null
  }

  moveLine(id: number, targetId: number, placement: 'before' | 'after'): void {
    const line = this.lines.find((each) => each.id === id)
    if (!line || id === targetId) return
    const moved = this.rows.splice(this.indexOf(id), line.value ? 2 : 1)
    const target = this.lines.find((each) => each.id === targetId)
    if (!target) return
    const start = this.indexOf(targetId)
    this.rows.splice(placement === 'before' ? start : start + (target.value ? 2 : 1), 0, ...moved)
  }

  stepLine(rowId: number, step: -1 | 1): void {
    const at = this.lines.findIndex((line) => line.id === rowId || line.value?.id === rowId)
    const target = this.lines[at + step]
    if (at >= 0 && target) this.moveLine(this.lines[at].id, target.id, step < 0 ? 'before' : 'after')
  }

  pasteLines(id: number, start: number, end: number, text: string): number | null {
    const pasted = text.split(/\r\n|\r|\n/).filter((line) => line !== '')
    const index = this.indexOf(id)
    const row = this.rows[index]
    if (!row || pasted.length < 2) return null
    pasted[pasted.length - 1] += row.text.slice(end)
    row.text = row.text.slice(0, start) + pasted[0]
    let last = index
    for (const line of pasted.slice(1)) {
      this.insert(last + 1, line, this.isValueAfter(last, line))
      last += 1
    }
    const next = this.rows[last + 1]
    if (next?.isValue) next.isValue = this.isValueAfter(last, next.text)
    return this.rows[last].id
  }

  private isValueAfter(index: number, text: string): boolean {
    const before = this.rows[index]
    return !before.isValue && takesValue(before.text, text)
  }

  private indexOf(id: number): number {
    return this.rows.findIndex((row) => row.id === id)
  }

  private insert(index: number, text: string, isValue: boolean): number {
    const row = newRow(text, isValue)
    this.rows.splice(index, 0, row)
    return row.id
  }
}

export interface LaunchFields {
  command: string
  readonly args: McpArguments
}

export function pasteCommandLine(event: ClipboardEvent, launch: LaunchFields): void {
  const split = splitCommandLine(event.clipboardData?.getData('text/plain') ?? '')
  if (!split.ok || split.launch.args.length === 0) return
  event.preventDefault()
  launch.command = split.launch.command
  launch.args.replace(split.launch.args)
}
