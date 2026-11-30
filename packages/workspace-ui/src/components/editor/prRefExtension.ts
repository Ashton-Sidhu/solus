import type { RepoRef } from '@solus/contracts/providers'
import { parsePullRequestReferenceHref } from '@solus/contracts/providers'
import { createReferenceNode } from './lib/reference-node'
import { prReferencePrefix } from './reference-tokens'
import { TOKEN_ICONS } from './tokenStyle'

export interface PrRefAttrs {
  number: number
  title: string
  /** Set for a pull request of another repository of the session, with the folder it was picked from. */
  repo: RepoRef | null
  cwd: string | null
}

export const PrRefExtension = createReferenceNode<PrRefAttrs>({
  name: 'prReference',
  scheme: 'pr',
  dataAttr: 'data-pr-ref',
  attrs: {
    number: { default: null },
    title: { default: '' },
    repo: { default: null },
    cwd: { default: null },
  },
  // The link text carries `#N ` (or `repo#N `) ahead of the title; the chip re-adds it.
  fromUrl: (url, label) => {
    const reference = parsePullRequestReferenceHref(url.href)
    const number = reference?.number ?? Number(url.searchParams.get('number'))
    const prefix = prReferencePrefix({ number, repo: reference?.repo })
    return {
      number,
      title: label.startsWith(prefix) ? label.slice(prefix.length).trimStart() : label,
      repo: reference?.repo ?? null,
      cwd: reference?.cwd ?? null,
    }
  },
  toToken: (attrs) => ({
    kind: 'pr',
    number: attrs.number ?? 0,
    title: attrs.title ?? '',
    ...(attrs.repo && { repo: attrs.repo }),
    ...(attrs.cwd && { cwd: attrs.cwd }),
  }),
  idOf: (attrs) => `${attrs.repo ? `${attrs.repo.host}/${attrs.repo.owner}/${attrs.repo.repo}` : ''}#${attrs.number}`,
  label: (attrs) => `${prReferencePrefix({ number: attrs.number, repo: attrs.repo ?? undefined })} ${attrs.title}`,
  variant: () => 'pr',
  icon: () => TOKEN_ICONS.pr,
})
