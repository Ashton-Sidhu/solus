import { getContext, setContext } from 'svelte'
import { GLYPH } from '../../editor/unified-autocomplete/kinds'
import { highlightParts } from '../../editor/unified-autocomplete/rank'
import type { MenuRow } from '../../editor/unified-autocomplete/rows'
import type { MentionSource } from './mention-picker.svelte'


export interface CodeHostAccount {
  login: string
  avatarUrl?: string
}

export interface CodeHostMentions {
  accounts: () => readonly CodeHostAccount[]
  warm: () => void
}

const KEY = Symbol('code-host-mentions')

export function setCodeHostMentions(mentions: CodeHostMentions): void {
  setContext(KEY, mentions)
}

export function getCodeHostMentions(): CodeHostMentions | null {
  return getContext<CodeHostMentions | undefined>(KEY) ?? null
}

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/

export function isMentionableLogin(login: string): boolean {
  return LOGIN.test(login)
}

const MAX_ACCOUNTS = 8

export function codeHostMentionQuery(textBeforeCursor: string): string | null {
  const match = /(?:^|[\s(])@([A-Za-z0-9-]{0,39})$/.exec(textBeforeCursor)
  return match ? match[1]! : null
}

export function codeHostMentionCandidates(accounts: readonly CodeHostAccount[], query: string): CodeHostAccount[] {
  const needle = query.toLowerCase()
  if (!needle) return [...accounts]
  const starts: CodeHostAccount[] = []
  const contains: CodeHostAccount[] = []
  for (const account of accounts) {
    const at = account.login.toLowerCase().indexOf(needle)
    if (at === 0) starts.push(account)
    else if (at > 0) contains.push(account)
  }
  return [...starts, ...contains]
}

export function codeHostMentionRows(candidates: readonly CodeHostAccount[], query: string): MenuRow[] {
  if (candidates.length === 0) return []
  const needle = query.toLowerCase()
  return [
    { type: 'label', key: 'people', label: 'People', hint: candidates.length > MAX_ACCOUNTS ? `${MAX_ACCOUNTS} of ${candidates.length}` : '' },
    ...candidates.slice(0, MAX_ACCOUNTS).map((account): MenuRow => {
      const at = needle ? account.login.toLowerCase().indexOf(needle) : -1
      return {
        type: 'item',
        key: `login:${account.login}`,
        item: {
          id: `login:${account.login}`,
          title: account.login,
          meta: '',
          when: '',
          icon: GLYPH.person,
          account,
          mono: false,
          monoMeta: false,
          token: { kind: 'login', login: account.login },
        },
        parts: highlightParts(account.login, at >= 0 ? [[at, at + needle.length]] : []),
        showKind: false,
      }
    }),
  ]
}

export function codeHostMentionSource(mentions: CodeHostMentions): MentionSource {
  return {
    query: codeHostMentionQuery,
    rows: (query) => codeHostMentionRows(codeHostMentionCandidates(mentions.accounts(), query), query),
    warm: mentions.warm,
    insert: (item, editor) => item.token.kind === 'login' && editor.insertReference(item.token, /@[A-Za-z0-9-]*$/),
  }
}
