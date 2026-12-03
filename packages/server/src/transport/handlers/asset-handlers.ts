import { z } from 'zod'
import { assertRpcAccess, authorize, RpcAccessError, type ResourceAccess } from '../../admission/access-policy'
import { assertPathInScope, pathScopeOf } from '../../data/sessions/guest-path-scope'
import { projectRootForRequest } from '../../files/file-preview'
import { createAssetUrl, createFileDownloadUrl, createSessionAttachmentUrl, findAssetUrl, NotAttachedError, writeAssetUpload } from '../../data/assets/assets'
import { createArtifactPageUrl } from '../../data/works/artifact-page'
import { recordScopeOf } from '../../admission/principal'
import type { SolusServer } from '../server'

const sessionAttachmentUrlRequestSchema = z.object({ path: z.string().min(1), name: z.string().optional(), download: z.boolean().optional() })

export function registerAssetHandlers(server: SolusServer, resources?: ResourceAccess): void {
  server.register('assetUpload', async (args) => writeAssetUpload(args[0]))
  server.register('assetCreateUrl', async (args, { principal }) => {
    const [ctx, request] = args
    // An artifact version is read in the caller's record scope, as `loadWorkRevision` reads it.
    const page = request.assetId ? await createArtifactPageUrl(recordScopeOf(principal), request.assetId) : null
    if (page) return page
    if (!request.download) return createAssetUrl(ctx, request)
    if (!server.servesExecution()) throw new Error('This host does not serve checkout files.')
    await assertRpcAccess('readProjectFile', principal, [], resources)
    const sessionId = ctx?.session.sessionId
    if (sessionId) {
      const refusal = await authorize(principal, 'read.files', { kind: 'session', id: sessionId }, { name: 'assetCreateUrl', resources })
      if (refusal) throw new Error(refusal.detail)
    }
    assertPathInScope('readProjectFile', principal, ctx ? projectRootForRequest(ctx, request.cwd) : null)
    if (request.assetId) throw new Error('The download needs a session file path.')
    return createFileDownloadUrl(ctx, request, { scope: pathScopeOf(principal) })
  })
  // The gate names the session (`read.transcript`); the signer bounds the path to that session's uploads.
  // A member's call that names no session passes the gate, and finds no folder here.
  server.register('sessionAttachmentUrl', async ([ctx, request], { principal }) => {
    try {
      return await createSessionAttachmentUrl(ctx?.session?.sessionId ?? '', sessionAttachmentUrlRequestSchema.parse(request))
    } catch (error) {
      // A path outside the session is refused as access is, so the client gets FORBIDDEN, as a guest's checkout read does.
      if (error instanceof NotAttachedError) throw new RpcAccessError('sessionAttachmentUrl', principal.kind, error.message)
      throw error
    }
  })
  server.register('assetFindUrl', async (args) => {
    const [ctx, request] = args
    return findAssetUrl(ctx, request)
  })
}
