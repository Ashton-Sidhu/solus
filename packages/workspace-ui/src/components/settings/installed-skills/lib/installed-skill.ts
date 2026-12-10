import { parseSkillSource, type InstalledSkill, type SkillPreviewFailure } from '@solus/contracts/skill-types'

export function installedSkillSource(skill: InstalledSkill): { url: string; label: string } | null {
  if (!skill.source) return null
  const source = parseSkillSource(skill.source) ?? parseSkillSource(`https://${skill.source}`)
  if (!source) return null
  return source.kind === 'github'
    ? { url: `https://github.com/${source.owner}/${source.repo}`, label: 'GitHub' }
    : { url: `https://${source.host}`, label: source.host }
}

export function unreadText(skill: InstalledSkill, failure: SkillPreviewFailure, hostLabel: string): string {
  return failure === 'not-found'
    ? `There is no SKILL.md to show in ${skill.path}.`
    : `${hostLabel} could not read this skill.`
}
