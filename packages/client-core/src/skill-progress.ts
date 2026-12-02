import type { SkillProgressEvent } from '@solus/contracts/skill-types'
import { PROVIDER_NAMES } from './provider-startup'

/**
 * What a person reads while the host reads a skill source or installs a skill:
 * the same words on desktop, web, and mobile. A clone shows Git's own step and
 * percentage (`Receiving objects · 42%`).
 */
export function skillProgressLabel(event: SkillProgressEvent): string {
  switch (event.phase) {
    case 'cloning':
      return event.percent === undefined ? 'Cloning the repository…' : `${event.detail ?? 'Cloning'} · ${event.percent}%`
    case 'reading':
      return event.detail ? `Reading the skills of ${event.detail}…` : 'Looking for skills…'
    case 'installing': {
      const names = (event.agents ?? []).map((agent) => PROVIDER_NAMES[agent])
      return names.length ? `Installing for ${names.join(', ')}…` : 'Installing…'
    }
    case 'finishing':
      return 'Loading the new skill…'
  }
}
