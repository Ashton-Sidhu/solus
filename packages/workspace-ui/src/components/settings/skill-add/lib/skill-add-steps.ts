import type { SkillProgressEvent, SourceSkillsFailure } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'
import type { TimelineStepCopy, TimelineStepState } from '../../../ui/timeline'

/**
 * Adding skills is three steps for every source (docs/skills.md): Source
 * (a skills.sh search, a GitHub repository, or a website), Choose, and
 * Install. These answers are what the horizontal timeline shows for each.
 */
export type SkillAddPhase = 'source' | 'choose' | 'install' | 'done'

/** One chosen skill during and after an install. */
export type SkillRowState = 'queued' | 'working' | 'done' | 'failed'

/** Settings installs on a host; the agent profile adds a reference each host installs later. */
export type SkillAddVerb = 'Install' | 'Add'

export interface SkillAddView {
  phase: SkillAddPhase
  verb: SkillAddVerb
  /** A search or a source read is running. */
  reading: boolean
  /** `owner/repo` or a host while one is read or after; null for a skills.sh search. */
  source: string | null
  failure: SourceSkillsFailure | null
  /** The search answered with no skills. */
  isEmpty: boolean
  /** The token field is open and the source has not been read with it yet. */
  waitingForToken: boolean
  progress: SkillProgressEvent | null
  resultCount: number
  selected: readonly RemoteSkill[]
  rows: readonly SkillRowState[]
  /** Who the skills reach: the host's agents, such as "Claude Code, Codex", or the profile. */
  audience: string
}

export interface SkillAddStep {
  state: TimelineStepState
  copy: TimelineStepCopy
  /** Fills the connector after the step while a clone reports a percentage. */
  progress?: number
}

function openSource(marker: TimelineStepState['marker'], detail: string, progress?: number): SkillAddStep {
  const step: SkillAddStep = { state: { number: 1, status: 'open', marker }, copy: { title: 'Source', detail } }
  if (progress !== undefined) step.progress = progress
  return step
}

/** While a search or a read runs: a percentage only while Git reports one. */
function readingSource(view: SkillAddView): SkillAddStep {
  const event = view.progress
  if (!view.source) return openSource('spinner', 'Searching skills.sh…')
  if (event?.phase === 'cloning' && event.percent !== undefined) return openSource('spinner', `${event.detail ?? 'Cloning'} ${event.percent}%`, event.percent)
  if (event?.phase === 'reading') return openSource('spinner', 'Looking for skills…')
  return openSource('spinner', `Reading ${view.source}…`)
}

const FAILURE_DETAIL = {
  'no-access': (source: string | null) => `Could not clone ${source ?? 'the repository'}`,
  timeout: () => 'The clone took too long',
  invalid: () => 'Not a repository or website',
  unreachable: (source: string | null) => `Could not read ${source ?? 'the source'}`,
} satisfies Record<SourceSkillsFailure, (source: string | null) => string>

function sourceStep(view: SkillAddView): SkillAddStep {
  if (view.phase !== 'source') {
    const what = view.source ?? 'skills.sh'
    const count = view.source ? `${view.resultCount} ${view.resultCount === 1 ? 'skill' : 'skills'}` : `${view.resultCount} results`
    return { state: { number: 1, status: 'done', marker: 'check' }, copy: { title: 'Source', detail: `${what} · ${count}` } }
  }
  if (view.reading) return readingSource(view)
  if (view.failure) return openSource('failed', FAILURE_DETAIL[view.failure](view.source))
  if (view.waitingForToken) return openSource('number', 'Waiting for a token')
  if (view.isEmpty) return openSource('number', 'No skills found')
  return openSource('number', 'skills.sh, a repo, or a website')
}

function chooseStep(view: SkillAddView): SkillAddStep {
  const title = 'Choose'
  if (view.phase === 'source') return { state: { number: 2, status: 'next', marker: 'number' }, copy: { title, detail: 'Pick skills' } }
  if (view.phase === 'choose') {
    const repositories = new Set(view.selected.map((skill) => skill.repo)).size
    const detail = `${view.selected.length} of ${view.resultCount} selected${!view.source && repositories > 1 ? ` · ${repositories} repositories` : ''}`
    return { state: { number: 2, status: 'open', marker: 'number' }, copy: { title, detail } }
  }
  const count = view.rows.length
  return { state: { number: 2, status: 'done', marker: 'check' }, copy: { title, detail: `${count} ${count === 1 ? 'skill' : 'skills'}` } }
}

function installStep(view: SkillAddView): SkillAddStep {
  const title = view.verb
  if (view.phase === 'source' || view.phase === 'choose') {
    return { state: { number: 3, status: 'next', marker: 'number' }, copy: { title, detail: view.audience } }
  }
  const finished = view.rows.filter((row) => row === 'done').length
  const failed = view.rows.filter((row) => row === 'failed').length
  if (view.phase === 'install') {
    return { state: { number: 3, status: 'open', marker: 'spinner' }, copy: { title, detail: `${finished + failed + 1} of ${view.rows.length} · ${view.audience}` } }
  }
  const past = view.verb === 'Install' ? 'installed' : 'added'
  if (failed === 0) return { state: { number: 3, status: 'done', marker: 'check' }, copy: { title, detail: `${finished} ${past} · ${view.audience}` } }
  return {
    state: { number: 3, status: 'done', marker: finished === 0 ? 'failed' : 'warning' },
    copy: { title, detail: `${finished} ${past} · ${failed} failed` },
  }
}

export function skillAddSteps(view: SkillAddView): [SkillAddStep, SkillAddStep, SkillAddStep] {
  return [sourceStep(view), chooseStep(view), installStep(view)]
}

/** The line under a chosen skill while it installs and after. `stage` is the host's words for the skill that installs now. */
export function skillRowDetail(skill: RemoteSkill, state: SkillRowState | undefined, verb: SkillAddVerb, error: string | undefined, stage: string | null): string {
  if (state === 'working') return stage ?? (verb === 'Install' ? 'Installing…' : 'Adding…')
  if (state === 'done') return verb === 'Install' ? `Installed · ${skill.repo}` : `Added to your profile · ${skill.repo}`
  if (state === 'failed') return error ?? 'Failed'
  return `Waiting · ${skill.repo}`
}

/** A skill already present under the same name from another source: choosing it replaces that one for every agent. */
export interface SkillNameConflict {
  skill: RemoteSkill
  installedFrom: string | null
}

export function nameConflicts(selected: readonly RemoteSkill[], present: readonly { name: string; source: string | null }[]): SkillNameConflict[] {
  return selected.flatMap((skill) => {
    const other = present.find((item) => item.name === skill.name && item.source !== skill.repo)
    return other ? [{ skill, installedFrom: other.source }] : []
  })
}
