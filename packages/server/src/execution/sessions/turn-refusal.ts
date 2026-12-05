import type { TurnRefusal } from '@solus/contracts/organization-scope'

export class TurnRefusedError extends Error {
  constructor(readonly code: TurnRefusal, message: string) {
    super(message)
    this.name = 'TurnRefusedError'
  }
}
