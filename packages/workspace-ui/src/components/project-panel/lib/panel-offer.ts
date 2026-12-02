import type { ThreadGoal } from '@solus/contracts/types'
import type { SessionEnvironment } from '../../../contexts/git/session-environment.store.svelte'

/**
 * Whether Solus offers the project panel for a session. The panel holds Git,
 * running servers, and agents: the facts of technical work. A session whose
 * folder is not a Git repository has none of them, so there the panel, its
 * button, and its shortcut are absent. Until the host says which it is, the
 * panel is not offered, so it never shows and then goes away.
 *
 * A goal is the one exception: the panel is the only place a wide client shows
 * it, so a session with a goal keeps the panel in any folder.
 */
export function offersProjectPanel(
  environment: Pick<SessionEnvironment, 'checkout' | 'status'>,
  goal: ThreadGoal | null | undefined,
): boolean {
  return !!goal || !!environment.checkout || !!environment.status
}
