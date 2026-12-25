import type { RunErrorCode } from '@solus/contracts/service-runs'

export const REPOSITORY_FAILED = 'The host could not prepare a repository of the run. The session on the host shows the reason.'
export const AGENT_FAILED = 'The agent stopped with an error. The session on the host shows the reason.'

export class RunFailure extends Error {
  constructor(readonly code: RunErrorCode, detail: string) {
    super(detail)
    this.name = 'RunFailure'
  }
}
