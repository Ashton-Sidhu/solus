import { SearchQuery } from '@solus/contracts/search-query'
import type { Component } from 'svelte'

export interface Command {
  id: string
  label: string
  detail?: string
  group: string
  keywords?: string[]
  icon?: Component
  image?: string
  hint?: string
  children?: Command[]
  searchChildren?: boolean
  searchOnly?: boolean
  run?: () => void
}

export interface CommandGroup {
  title: string
  items: Command[]
}

export type CommandSelectionMove =
  | 'first'
  | 'last'
  | 'next'
  | 'previous'
  | 'next-group'
  | 'previous-group'

function commandScore(command: Command, query: SearchQuery): number {
  const needle = query.text.toLowerCase()
  const labelText = command.label.toLowerCase()
  if (labelText === needle) return 250
  const label = query.matchName(command.label)
  if (label) return 100 + label.score
  const fields = [command.label, command.group, ...(command.keywords ?? [])]
  if (query.exactPhrase) {
    return fields.some((field) => query.holdsEveryWord(field)) ? 1 : 0
  }
  if (labelText.includes(needle)) return 100
  return query.matchName(fields.join(' '))?.score ??
    (fields.some((field) => field.toLowerCase().includes(needle)) ? 1 : 0)
}

export function filterCommands(commands: Command[], query: string): Command[] {
  const trimmed = query.trim()
  if (!trimmed) return commands
  const search = new SearchQuery(trimmed)
  return commands
    .map((command) => ({ command, score: commandScore(command, search) }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ command }) => command)
}

export const SUB_PAGE_ROWS_SHOWN = 100

export function commandsShown(commands: Command[], query: string, isSubPage: boolean) {
  const q = isSubPage ? query.trim() : query.trim().replace(/^>\s*/, '')
  const candidates = !isSubPage && q
    ? commands.flatMap((command) => command.searchChildren ? [command, ...(command.children ?? [])] : [command])
    : commands
  const matched = q ? filterCommands(candidates, q)
    : isSubPage ? candidates : candidates.filter((command) => !command.searchOnly)
  const shown = isSubPage ? matched.slice(0, SUB_PAGE_ROWS_SHOWN) : matched
  return { shown, hiddenCount: matched.length - shown.length }
}

export function groupCommands(commands: Command[]): CommandGroup[] {
  const map = new Map<string, Command[]>()
  for (const c of commands) {
    let arr = map.get(c.group)
    if (!arr) {
      arr = []
      map.set(c.group, arr)
    }
    arr.push(c)
  }
  return Array.from(map.entries()).map(([title, items]) => ({ title, items }))
}

export function retainCommandSelection(
  commands: Command[],
  selectedCommandId: string,
): string {
  return commands.some((command) => command.id === selectedCommandId)
    ? selectedCommandId
    : commands[0]?.id ?? ''
}

export function moveCommandSelection(
  commands: Command[],
  selectedCommandId: string,
  move: CommandSelectionMove,
  loop = false,
): string {
  if (commands.length === 0) return ''

  const selectedIndex = commands.findIndex((command) => command.id === selectedCommandId)
  const currentIndex = selectedIndex >= 0 ? selectedIndex : 0

  if (move === 'first') return commands[0]!.id
  if (move === 'last') return commands.at(-1)!.id

  if (move === 'next' || move === 'previous') {
    const offset = move === 'next' ? 1 : -1
    const nextIndex = selectedIndex < 0 && move === 'next'
      ? 0
      : currentIndex + offset
    if (nextIndex >= 0 && nextIndex < commands.length) {
      return commands[nextIndex]!.id
    }
    if (!loop) return commands[currentIndex]!.id
    return move === 'next' ? commands[0]!.id : commands.at(-1)!.id
  }

  const direction = move === 'next-group' ? 1 : -1
  const currentGroup = commands[currentIndex]!.group
  let candidateIndex = currentIndex + direction
  while (
    candidateIndex >= 0 &&
    candidateIndex < commands.length &&
    commands[candidateIndex]!.group === currentGroup
  ) {
    candidateIndex += direction
  }

  if (candidateIndex < 0 || candidateIndex >= commands.length) {
    if (!loop) return commands[currentIndex]!.id
    candidateIndex = move === 'next-group' ? 0 : commands.length - 1
  }

  const targetGroup = commands[candidateIndex]!.group
  while (
    candidateIndex > 0 &&
    commands[candidateIndex - 1]!.group === targetGroup
  ) {
    candidateIndex -= 1
  }
  return commands[candidateIndex]!.id
}
