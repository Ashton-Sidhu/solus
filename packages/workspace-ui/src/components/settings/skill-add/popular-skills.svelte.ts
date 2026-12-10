import type { HostApi } from '@solus/client-core/host-api'
import type { RemoteSkill } from '@solus/contracts/types'

export class PopularSkills {
  skills = $state.raw<RemoteSkill[]>([])
  status = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle')

  async load(api: Pick<HostApi, 'skillsPopular'>): Promise<void> {
    if (this.status === 'loading' || this.status === 'ready') return
    this.status = 'loading'
    try {
      this.skills = await api.skillsPopular()
      this.status = 'ready'
    } catch {
      this.status = 'failed'
    }
  }
}
