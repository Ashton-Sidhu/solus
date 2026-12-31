import { z } from 'zod'
import { assertRpcAccess, authorize, RpcAccessError, type ResourceAccess } from '../../admission/access-policy'
import { assertPathInScope, pathScopeOf } from '../../data/sessions/guest-path-scope'
import { projectRootForRequest } from '../../files/file-preview'
import { createAssetUrl, createFileDownloadUrl, createSessionAttachmentUrl, findAssetUrl, NotAttachedError, writeAssetUpload } from '../../data/assets/assets'
import { createFilesArchive, MAX_ARCHIVE_PATHS } from '../../data/assets/files-archive'
import { createArtifactPageUrl } from '../../data/works/artifact-page'
import type { SolusServer } from '../server'

const sessionAttachmentUrlRequestSchema = z.object({ path: z.string().min(1), name: z.string().optional(), download: z.boolean().optional() })

const projectFilesArchiveRequestSchema = z.object({ paths: z.array(z.string().min(1)).min(1).max(MAX_ARCHIVE_PATHS), cwd: z.string().optional() })

export function registerAssetHandlers(server: SolusServer, resources?: ResourceAccess): void {
  server.register('assetUpload', async (args) => writeAssetUpload(args[0]))
  server.register('assetCreateUrl', async (args, { actor, principal }) => {
    const [ctx, request] = args
    const page = request.assetId ? await createArtifactPageUrl(actor, request.assetId) : null
    if (page) return page
    if (!request.download) return createAssetUrl(actor, ctx, request)
    if (!server.servesExecution()) throw new Error('This host does not serve checkout files.')
    await assertRpcAccess('readProjectFile', principal, [], resources)
    const sessionId = ctx?.session.sessionId
    if (sessionId) {
      const refusal = await authorize(principal, 'read.files', { kind: 'session', id: sessionId }, { name: 'assetCreateUrl', resources })
      if (refusal) throw new Error(refusal.detail)
    }
    assertPathInScope('readProjectFile', principal, ctx ? projectRootForRequest(ctx, request.cwd) : null)
    if (request.assetId) throw new Error('The download needs a session file path.')
    return createFileDownloadUrl(actor, ctx, request, { scope: pathScopeOf(principal) })
  })
  server.register('projectFilesArchive', async ([ctx, rawRequest], { actor, principal }) => {
    const { paths, cwd } = projectFilesArchiveRequestSchema.parse(rawRequest)
    const checkout = projectRootForRequest(ctx, cwd)
    assertPathInScope('projectFilesArchive', principal, checkout)
    if (!checkout) throw new Error('No project directory is available.')
    return createFilesArchive(actor, { checkout, paths, scope: pathScopeOf(principal) })
  })
  server.register('sessionAttachmentUrl', async ([ctx, request], { principal }) => {
    try {
      return await createSessionAttachmentUrl(ctx?.session?.sessionId ?? '', sessionAttachmentUrlRequestSchema.parse(request))
    } catch (error) {
      if (error instanceof NotAttachedError) throw new RpcAccessError('sessionAttachmentUrl', principal.kind, error.message)
      throw error
    }
  })
  server.register('assetFindUrl', async (args, { actor }) => {
    const [ctx, request] = args
    return findAssetUrl(actor, ctx, request)
  })
}
