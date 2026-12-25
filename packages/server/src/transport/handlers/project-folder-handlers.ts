import { cp, rename, rm } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { z } from 'zod'
import { projectPublishFolderRequestSchema } from '@solus/contracts/kept-folders'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import type { ProjectRepository } from '@solus/contracts/shared-projects'
import type { GithubPublishRepositoryResult } from '@solus/contracts/types'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { freeFolderIn, type KeptFolders } from '../../execution/projects/kept-folders'
import { forgetKeptFolderRemote, keptFolderAddressAt, prepareFolderForPublish } from '../../git/kept-folder-git'
import { publishRepositoryToGithub } from '../../git/github-publish'
import { forgetRepositoryKey } from '../../git/git-helpers'
import { createLogger } from '../../logger'
import { resolveHomePath } from '../../platform/paths'
import { clientFor } from '../../providers/github/octokit'
import { githubCredentials } from '../../providers/github/credentials'
import { projectsRootFor } from '../../workspace'
import type { SolusServer } from '../server'

const log = createLogger('main', 'project-folder-handlers')

const idSchema = z.string().min(1).max(200)
const pathSchema = z.string().min(1).max(4096)

function hostPath(method: Parameters<typeof assertPathInScope>[0], path: string, principal: Parameters<typeof assertPathInScope>[1]): string {
  const folder = resolve(resolveHomePath(pathSchema.parse(path)))
  assertPathInScope(method, principal, folder)
  return folder
}

function publishFailure(result: GithubPublishRepositoryResult): string {
  if (result.repository.status === 'failed') return result.repository.error
  if (result.remote.status === 'failed') return result.remote.error
  if (result.push.status === 'failed') return result.push.error
  return 'Solus could not publish the folder to GitHub.'
}

export function registerProjectFolderHandlers(server: SolusServer, keptFolders: Pick<KeptFolders, 'keep'>): void {
  server.register('projectKeepFolder', async ([organizationId, sharedProjectId, path], ctx) => {
    const folder = hostPath('projectKeepFolder', path, ctx.principal)
    return keptFolders.keep(ctx.principal, idSchema.parse(organizationId), idSchema.parse(sharedProjectId), folder)
  })

  server.register('projectPublishFolder', async ([path, request], ctx): Promise<ProjectRepository> => {
    const folder = hostPath('projectPublishFolder', path, ctx.principal)
    const { owner, name, private: isPrivate } = projectPublishFolderRequestSchema.parse(request)
    const [credential] = await githubCredentials().chain('github.com', folder, `${owner}/${name}`)
    if (!credential) throw new Error('Connect GitHub on this host before you publish.')
    await prepareFolderForPublish(folder)
    const wasKept = await keptFolderAddressAt(folder) !== null
    const result = await publishRepositoryToGithub({ client: await clientFor(credential), cwd: folder, owner, name, private: isPrivate, protocol: 'https', token: credential.token })
    if (!result.success || result.repository.status === 'failed') throw new Error(publishFailure(result))
    if (wasKept) await forgetKeptFolderRemote(folder)
    forgetRepositoryKey(folder)
    const repositoryKey = repositoryKeyFromRemoteUrl(result.repository.url)
    if (!repositoryKey) throw new Error('Solus could not read the address of the new repository.')
    log.info('project_folder_published', { repositoryKey, wasKept })
    return { repositoryKey, name: result.repository.fullName.split('/').at(-1) ?? name, defaultBranch: result.push.status === 'pushed' ? result.push.branch : null }
  })

  server.register('projectFolderMove', async ([path], ctx) => {
    const folder = hostPath('projectFolderMove', path, ctx.principal)
    const target = freeFolderIn(projectsRootFor(ctx.principal), basename(folder))
    try {
      await rename(folder, target)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EXDEV')) throw error
      await cp(folder, target, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })
      await rm(folder, { recursive: true, force: true })
    }
    log.info('project_folder_moved', { from: folder, to: target })
    return target
  })
}
