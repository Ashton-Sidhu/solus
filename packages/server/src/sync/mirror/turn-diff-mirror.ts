import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TurnSnapshot } from '@solus/contracts/git-types'
import { writeTurnDiffPatch } from '../../git/session-code-bundle'
import { createLogger } from '../../logger'
import { appendDelivery, kindSupported } from '../delivery-queue'
import { TURN_DIFF_PATCH_BYTES, type TurnDiffMirrorPayload } from '../runner-protocol'
import { turnDiffDestination } from './transcript-mirror'

const log = createLogger('main', 'turn-diff-mirror')

export interface EndedTurn {
  sessionId: string
  turnIndex: number
  endedAt: number
  repoRoot: string
  snapshots: ReadonlyArray<Pick<TurnSnapshot, 'fromTreeSha' | 'toTreeSha' | 'filesChanged' | 'additions' | 'deletions'>>
}

export async function mirrorTurnDiff(turn: EndedTurn): Promise<void> {
  const first = turn.snapshots[0]
  const last = turn.snapshots.at(-1)
  if (!first || !last || first.fromTreeSha === last.toTreeSha) return
  const destination = await turnDiffDestination(turn.sessionId)
  if (!destination || !kindSupported(destination.organizationId, 'turn-diff')) return
  const scratch = await mkdtemp(join(tmpdir(), 'solus-turn-diff-'))
  try {
    const patchFile = join(scratch, 'turn.patch')
    await writeTurnDiffPatch(turn.repoRoot, first.fromTreeSha, last.toTreeSha, patchFile)
    const { size } = await stat(patchFile)
    const sum = (count: (snapshot: EndedTurn['snapshots'][number]) => number): number => turn.snapshots.reduce((total, snapshot) => total + count(snapshot), 0)
    const payload: TurnDiffMirrorPayload = {
      sessionId: turn.sessionId, turnIndex: turn.turnIndex, endedAt: turn.endedAt,
      filesChanged: sum((snapshot) => snapshot.filesChanged), additions: sum((snapshot) => snapshot.additions), deletions: sum((snapshot) => snapshot.deletions),
      patch: size > TURN_DIFF_PATCH_BYTES ? null : await readFile(patchFile, 'utf8'),
    }
    appendDelivery(destination, 'turn-diff', [{ key: `${turn.sessionId}:${turn.turnIndex}`, payload }])
    log.info('turn_diff_mirrored', { sessionId: turn.sessionId, organizationId: destination.organizationId, turnIndex: turn.turnIndex, bytes: size, tooLarge: payload.patch === null })
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
