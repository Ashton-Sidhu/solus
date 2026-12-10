import { SvelteMap } from 'svelte/reactivity'
import type { SkillPreview, SkillPreviewFailure, SkillPreviewResult } from '@solus/contracts/skill-types'

export type SkillPreviewState =
  | { kind: 'loading' }
  | { kind: 'ready'; preview: SkillPreview }
  | { kind: 'failed'; reason: SkillPreviewFailure }

type ReadSkill = () => Promise<SkillPreviewResult>

export class SkillPreviews {
  private readonly states = new SvelteMap<string, SkillPreviewState>()

  has(skillId: string): boolean {
    return this.states.has(skillId)
  }

  stateOf(skillId: string): SkillPreviewState {
    return this.states.get(skillId) ?? { kind: 'loading' }
  }

  async load(skillId: string, read: ReadSkill): Promise<void> {
    if (this.states.has(skillId)) return
    const request: SkillPreviewState = { kind: 'loading' }
    this.states.set(skillId, request)
    const state = await read().then(
      (result): SkillPreviewState => result.ok ? { kind: 'ready', preview: result.preview } : { kind: 'failed', reason: result.reason },
      (): SkillPreviewState => ({ kind: 'failed', reason: 'unreachable' }),
    )
    if (this.states.get(skillId) === request) this.states.set(skillId, state)
  }

  retry(skillId: string, read: ReadSkill): Promise<void> {
    this.states.delete(skillId)
    return this.load(skillId, read)
  }

  clear(): void {
    this.states.clear()
  }
}
