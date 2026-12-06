import type { PromptImageRef, PromptOptions } from '@solus/contracts/types'
import { parseUserKey } from '@solus/contracts/user'
import { unattendedActorFor, type Actor } from '../../admission/actor'
import { storeAttachment } from '../../data/assets/attachment-store'
import { organizationOfSession } from '../../data/sessions/session-records'
import { createLogger } from '../../logger'
import type { AgentToolImage } from '../agents/tools/agent-tool'

const log = createLogger('SessionRuntime', 'session-wake.ts')

export type WakeVia = Extract<NonNullable<PromptOptions['via']>, 'pull-request-watch' | 'mcp-task' | 'resource-watch'>

const WAKE_LABELS = {
  'pull-request-watch': 'Pull request watch',
  'mcp-task': 'MCP task',
  'resource-watch': 'Resource watch',
} satisfies { [via in WakeVia]: string }

export interface WakeRecord {
  sessionId: string
  personKey: string | null
  completionWatchId?: string
}

export interface SessionWakeDeps {
  prompt: (sessionId: string, text: string, origin: Pick<PromptOptions, 'via' | 'imageAttachmentRefs' | 'clientPromptId'> & { actor?: Actor }) => Promise<void>
  attachmentsDir?: string
}

export function isPullRequestMergeWake(options: Pick<PromptOptions, 'via' | 'clientPromptId'>): boolean {
  return options.via === 'pull-request-watch' && options.clientPromptId?.startsWith('pr-merge-watch:') === true
}

export class UnattendedWakeRefusedError extends Error {
  constructor() {
    super('Only the owner of this host, or a member of the organization of this cloud machine, runs unattended work here.')
    this.name = 'UnattendedWakeRefusedError'
  }
}

export class SessionWake {
  constructor(private readonly deps: SessionWakeDeps) {}

  async send(record: WakeRecord, via: WakeVia, text: string, images: AgentToolImage[] = []): Promise<void> {
    const actor = await this.actorOf(record, via)
    const origin: Parameters<SessionWakeDeps['prompt']>[2] = { via, actor }
    if (record.completionWatchId) origin.clientPromptId = `pr-merge-watch:${record.completionWatchId}`
    if (images.length) origin.imageAttachmentRefs = await this.storedImages(record.sessionId, via, images)
    await this.deps.prompt(record.sessionId, text, origin)
  }

  private async actorOf(record: WakeRecord, via: WakeVia): Promise<Actor | undefined> {
    if (record.personKey === null) return undefined
    const user = { id: parseUserKey(record.personKey), displayName: record.personKey }
    const actor = unattendedActorFor(user, await organizationOfSession(record.sessionId), WAKE_LABELS[via])
    if (!actor) throw new UnattendedWakeRefusedError()
    return actor
  }

  private async storedImages(sessionId: string, via: WakeVia, images: AgentToolImage[]): Promise<PromptImageRef[]> {
    const refs: PromptImageRef[] = []
    for (const [index, image] of images.entries()) {
      const name = `${via}-image-${index + 1}.${image.mimeType.slice('image/'.length).replace('jpeg', 'jpg')}`
      try {
        const hostPath = await storeAttachment(sessionId, { name, mime: image.mimeType, dataUrl: `data:${image.mimeType};base64,${image.data}` }, this.deps.attachmentsDir)
        refs.push({ mimeType: image.mimeType, hostPath, name })
      } catch (error) {
        log.warn('session_wake_image_not_stored', { sessionId, via, error: error instanceof Error ? error.message : String(error) })
      }
    }
    return refs
  }
}
