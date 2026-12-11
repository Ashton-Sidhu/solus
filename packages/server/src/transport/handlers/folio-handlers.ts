import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { RpcMethod } from '@solus/contracts/rpc'
import { RpcAccessError } from '../../admission/access-policy'
import type { HandlerCtx, SolusServer } from '../server'
import { duplicateWork, loadWork } from '../../data/works/works'
import { Work } from '../../data/works/work'
import { expandHome } from '../../files/host-path'
import { applyWorkComment, readWorkAnnotations } from '../../data/works/work-annotations'
import { workCommentCommandSchema, type CommentActor } from '@solus/contracts/comment-commands'
import { attributionOf, ownerKeyOf, type Actor } from '../../admission/actor'
import { isHostAdmin, recordScopeOf } from '../../admission/principal'
import type { ShareManager } from '../../sharing/share-manager'
import { linkWorkToSessionTasks } from '../../data/works/work-tasks'
import { createLogger } from '../../logger'

const log = createLogger('main', 'folio-handlers')

function hiddenWork(method: RpcMethod, ctx: HandlerCtx): RpcAccessError {
  return new RpcAccessError(method, ctx.principal.kind, 'This work is not shared with you')
}

export async function readableWork(method: RpcMethod, ctx: HandlerCtx, workId: string): Promise<Work> {
  const work = await Work.openFor(ctx.actor, workId)
  if (!work) throw hiddenWork(method, ctx)
  return work
}

export function registerFolioHandlers(server: SolusServer, deps: { shares?: ShareManager } = {}): void {
  server.register('duplicateWork', async (args, ctx) => {
    const [id] = args
    const copy = await duplicateWork(recordScopeOf(ctx.principal), id, ownerKeyOf(ctx.actor) ?? undefined)
    await deps.shares?.shareWithOrganization({ kind: 'work', id: copy.id }, ctx.principal)
    return copy
  })

  server.register('linkWorkSession', async (args, ctx) => {
    const [id, sessionId] = args
    const organizationId = recordScopeOf(ctx.principal)
    const work = await Work.find(organizationId, id)
    if (!work) return
    await work.linkSession(sessionId)
    await linkWorkToSessionTasks(organizationId, work.record())
  })

  server.register('worksExport', async (args, ctx) => {
    const [request] = args
    const work = await loadWork(recordScopeOf(ctx.principal), request.workId)
    if (!work) throw new Error(`Work not found: ${request.workId}`)
    const path = expandHome(request.path)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, work.content, 'utf8')
    log.info('work_exported', { workId: work.id, type: work.type, path })
    return { path, bytes: Buffer.byteLength(work.content, 'utf8') }
  })

  server.register('loadWorkAnnotations', async (args, ctx) => {
    const [workId] = args
    const annotations = await readWorkAnnotations(ctx.actor, workId)
    if (!annotations) throw hiddenWork('loadWorkAnnotations', ctx)
    return annotations
  })

  const commentActor = async (actor: Actor, workId: string): Promise<CommentActor> => ({
    by: attributionOf(actor),
    canModerate: isHostAdmin(actor.principal) || (await deps.shares?.roleFor(actor.principal, { kind: 'work', id: workId }) ?? 'owner') === 'owner',
    now: Date.now(),
  })

  server.register('applyWorkComment', async (args, ctx) => {
    const [workId, rawCommand] = args
    const command = workCommentCommandSchema.parse(rawCommand)
    return applyWorkComment(recordScopeOf(ctx.principal), workId, command, await commentActor(ctx.actor, workId))
  })

  server.register('markWorkCommentRead', async (args, ctx) => {
    const [workId, commentId] = args
    return applyWorkComment(recordScopeOf(ctx.principal), workId, { kind: 'read', commentId }, await commentActor(ctx.actor, workId))
  })

  server.register('agentSaveWork', async (args, ctx) => {
    const [id, updates, expectedContentVersion] = args
    const organizationId = recordScopeOf(ctx.principal)
    const work = await Work.byId(organizationId, id)
    if (updates.content !== undefined) await work.updateContent({ content: updates.content, title: updates.title, expectedContentVersion, author: attributionOf(ctx.actor, { sessionId: '' }), reason: 'agent' })
    else if (updates.title !== undefined) await work.updateTitle({ title: updates.title })
    await linkWorkToSessionTasks(organizationId, work.record())
    return work.record()
  })

  server.register('loadWorkRevisions', async (args, ctx) => {
    const [id] = args
    return (await readableWork('loadWorkRevisions', ctx, id)).revisions()
  })

  server.register('loadWorkRevision', async (args, ctx) => {
    const [id, revisionId] = args
    return (await readableWork('loadWorkRevision', ctx, id)).revision(z.number().int().parse(revisionId))
  })

  server.register('restoreWorkRevision', async (args, ctx) => {
    const [id, revisionId, expectedContentVersion] = args
    const organizationId = recordScopeOf(ctx.principal)
    const work = await Work.byId(organizationId, id)
    await work.restoreRevision({ revisionId: z.number().int().parse(revisionId), expectedContentVersion, author: attributionOf(ctx.actor) })
    await linkWorkToSessionTasks(organizationId, work.record())
    return work.record()
  })

  server.register('setWorkPinned', async (args, ctx) => {
    const [id, pinned] = args
    await (await Work.find(recordScopeOf(ctx.principal), id))?.setPinned(pinned)
  })
}
