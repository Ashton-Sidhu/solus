import type { RecentProject } from '@solus/contracts/types'
import type { CloneIntent } from './clone-url'

export type HomeRow =
  | { key: string; kind: 'clone'; seed: string; repoName: string }
  | { key: string; kind: 'recent'; project: RecentProject }
  | { key: string; kind: 'action'; action: HomeAction }

export type HomeAction = 'new' | 'browse' | 'github' | 'clone-url'

export function homeRows(options: {
  intent: CloneIntent
  recents: RecentProject[]
  githubAvailable: boolean
}): HomeRow[] {
  const rows: HomeRow[] = []
  const { intent } = options
  if (intent.kind === 'clone-url' || intent.kind === 'owner-repo') {
    rows.push({ key: 'clone-intent', kind: 'clone', seed: intent.cloneUrl, repoName: intent.repoName })
  }
  for (const project of options.recents) {
    rows.push({ key: `recent:${project.path}`, kind: 'recent', project })
  }
  rows.push({ key: 'action:new', kind: 'action', action: 'new' })
  rows.push({ key: 'action:browse', kind: 'action', action: 'browse' })
  if (options.githubAvailable) rows.push({ key: 'action:github', kind: 'action', action: 'github' })
  rows.push({ key: 'action:clone-url', kind: 'action', action: 'clone-url' })
  return rows
}
