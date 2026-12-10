import type { SkillProgressEvent, SourceSkillsFailure } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'
import type { TimelineStepCopy, TimelineStepState } from '../../../ui/timeline'

export type SkillAddPhase = 'source' | 'choose' | 'install' | 'done'

export type SkillRowState = 'queued' | 'working' | 'done' | 'failed'

export type SkillAddVerb = 'Install' | 'Add'

export interface SkillAddView {
  phase: SkillAddPhase
  verb: SkillAddVerb
  reading: boolean
  source: string | null
  isPopular: boolean
  failure: SourceSkillsFailure | null
  isEmpty: boolean
  waitingForToken: boolean
  progress: SkillProgressEvent | null
  resultCount: number
  selected: readonly RemoteSkill[]
  rows: readonly SkillRowState[]
  audience: string
}

export interface SkillAddStep {
  state: TimelineStepState
  copy: TimelineStepCopy
  progress?: number
}

function openSource(marker: TimelineStepState['marker'], detail: string, progress?: number): SkillAddStep {
  const step: SkillAddStep = { state: { number: 1, status: 'open', marker }, copy: { title: 'Source', detail } }
  if (progress !== undefined) step.progress = progress
  return step
}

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
    if (view.isPopular) return { state: { number: 1, status: 'done', marker: 'check' }, copy: { title: 'Source', detail: 'Popular on skills.sh' } }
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
    const detail = `${view.selected.length}${view.isPopular ? '' : ` of ${view.resultCount}`} selected${!view.source && repositories > 1 ? ` · ${repositories} repositories` : ''}`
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

export function skillRowDetail(skill: RemoteSkill, state: SkillRowState | undefined, verb: SkillAddVerb, error: string | undefined, stage: string | null): string {
  if (state === 'working') return stage ?? (verb === 'Install' ? 'Installing…' : 'Adding…')
  if (state === 'done') return `${verb === 'Install' ? 'Installed' : 'In your profile'} · ${skill.repo}`
  if (state === 'failed') return error ?? (verb === 'Install' ? 'Not installed' : 'Not added')
  return `Waiting · ${skill.repo}`
}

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
