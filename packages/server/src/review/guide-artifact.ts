import { createHash } from 'node:crypto'
import type { GuideAttentionKind, GuideSection, GuideSignificance, ReviewGuide } from '@solus/contracts/review'
import type { RepoRef } from '@solus/contracts/providers'

export const REVIEW_GUIDE_ARTIFACT_NAME = 'Review guide'

const SIGNIFICANCE_LABELS = {
  core: 'Core',
  supporting: 'Supporting',
  'low-signal': 'Low signal',
} satisfies Record<GuideSignificance, string>

const ATTENTION_LABELS = {
  tradeoff: 'Tradeoff',
  contract: 'Contract',
  product: 'Product decision',
  risk: 'Risk',
  accessibility: 'Accessibility',
} satisfies Record<GuideAttentionKind, string>

function count(total: number, noun: string): string {
  return `${total} ${noun}${total === 1 ? '' : 's'}`
}

function sectionMarkdown(section: GuideSection, position: number, filesUrl: string): string {
  const additions = section.files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = section.files.reduce((sum, file) => sum + file.deletions, 0)
  const parts = [
    `## ${position}. ${section.title}`,
    `**${SIGNIFICANCE_LABELS[section.significance]}** · ${count(section.files.length, 'file')} · +${additions} −${deletions}`,
    section.explanation.trim(),
  ]
  if (section.attention) {
    parts.push(`> **${ATTENTION_LABELS[section.attention.kind]}.** ${section.attention.note.trim().replace(/\n/g, '\n> ')}`)
  }
  if (section.files.length) {
    const files = section.files.map((file) => {
      const anchor = createHash('sha256').update(file.path).digest('hex')
      return `- [\`${file.path}\`](${filesUrl}#diff-${anchor}) +${file.additions} −${file.deletions}`
    })
    parts.push(`<details>\n<summary>Files</summary>\n\n${files.join('\n')}\n\n</details>`)
  }
  return parts.join('\n\n')
}

export function reviewGuideMarkdown(guide: ReviewGuide, repo: RepoRef, number: number): string {
  const filesUrl = `https://${repo.host}/${repo.owner}/${repo.repo}/pull/${number}/files`
  const sections = [...guide.sections].sort((a, b) => a.order - b.order)
  return [
    `# ${guide.title}`,
    guide.summary.trim(),
    ...sections.map((section, index) => sectionMarkdown(section, index + 1, filesUrl)),
    `---\n\nSolus wrote this guide for commit \`${guide.headSha.slice(0, 7)}\`. Read the sections in this order.`,
  ].filter(Boolean).join('\n\n') + '\n'
}
