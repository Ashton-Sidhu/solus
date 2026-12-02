import type { SessionDeps } from '@solus/server/transport/handlers/session-handlers'

const unused = (): never => { throw new Error('This test sends no exchange.') }

/**
 * The orchestration parts of the session handlers, for a test that sends no
 * message between sessions: a conversation may answer any request, no session
 * runs on another host, and a use of the session role fails the test.
 */
export const NO_EXCHANGES: Pick<SessionDeps, 'orchestrator' | 'exchanges'> = {
  orchestrator: { mayAnswer: () => true, remoteHostFor: () => undefined },
  exchanges: { received: { accept: unused, launch: unused, settle: unused, watch: unused, decidePlan: unused }, send: unused },
}
