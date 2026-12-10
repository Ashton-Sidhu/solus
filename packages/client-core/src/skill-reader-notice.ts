import type { SkillPreviewFailure } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'

export type SkillReaderAction = 'open-source' | 'add-token' | 'retry'

export interface SkillReaderNotice {
  text: string
  action: SkillReaderAction
}

interface ReaderHost {
  hostLabel: string
  canPreview: boolean
  tokenAllowed: boolean
  verb: 'install' | 'add'
}

export function skillReaderNotice(skill: RemoteSkill, failure: SkillPreviewFailure | null, host: ReaderHost): SkillReaderNotice | null {
  if (!host.canPreview) return { text: `Update Solus on ${host.hostLabel} to read skills here. You can still ${host.verb} this one.`, action: 'open-source' }
  if (failure === 'not-found') {
    return { text: `Solus could not find this skill’s file in ${skill.repo}, so there is nothing to show here. You can still ${host.verb} it.`, action: 'open-source' }
  }
  if (failure === 'no-access' && host.tokenAllowed) {
    return { text: `${host.hostLabel} cannot read ${skill.repo}. If the repository is private, add a GitHub token to read and install the skill. Solus does not keep the token.`, action: 'add-token' }
  }
  if (failure === 'no-access') {
    return { text: `${host.hostLabel} cannot read ${skill.repo}. The agent profile cannot carry a token: each host must be able to read the repository.`, action: 'open-source' }
  }
  if (failure === 'unreachable') {
    return { text: `${host.hostLabel} could not reach ${skill.repo.includes('/') ? 'GitHub' : skill.repo}, so the skill did not load.`, action: 'retry' }
  }
  return null
}

export function skillSourceSite(skill: RemoteSkill): string {
  const host = new URL(skill.url).hostname.replace(/^www\./, '')
  return host === 'github.com' ? 'GitHub' : host
}

export function skillOwner(skill: RemoteSkill): string {
  return skill.repo.split('/')[0]!
}
