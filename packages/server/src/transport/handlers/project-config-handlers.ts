import { listProjectIdentities } from '../../project-config/project-identities'
import { loadProjectConfig, saveProjectConfig } from '../../project-config/project-config'
import { deleteProject, listFolders, recordProject, removeMemberProject, untrackProject } from '../../project-config/projects-manifest'
import type { SolusServer } from '../server'
import { resolveRepositoryKey } from '../../git/git-helpers'
import { projectsVisibleTo } from './setup-handlers'
import { formContainerProjects } from '../../execution/sessions/session-project-formation'
import { readAgentHistoryProjects } from '../../files/agent-history'
import { claudeConfigDir } from '../../execution/agents/claude/claude-agent'
import { hostCodexHome } from '../../execution/seats/seat-login'
import { join } from 'node:path'

export function registerProjectConfigHandlers(server: SolusServer): void {
  server.register('projectConfigLoad', (args) => {
    const [cwd] = args
    return loadProjectConfig(cwd)
  })
  server.register('projectConfigSave', async (args, ctx) => {
    const [cwd, config] = args
    const saved = await saveProjectConfig(cwd, config)
    await recordProject(cwd).catch(() => {})
    await formContainerProjects(cwd, ctx.actor)
    return saved
  })
  server.register('listFolders', async ([options], ctx) => {
    const visible = projectsVisibleTo(ctx.principal, await listFolders({ includeMissing: options?.includeMissing === true }))
    return Promise.all(visible.map(async (project) => ({
      ...project,
      repositoryKey: project.isMissing ? null : await resolveRepositoryKey(project.path),
    })))
  })
  server.register('listProjectIdentities', async (_args, ctx) => projectsVisibleTo(ctx.principal, await listProjectIdentities()))
  server.register('agentHistoryProjects', async () => readAgentHistoryProjects({
    roots: { claudeProjects: join(claudeConfigDir(), 'projects'), codexSessions: join(hostCodexHome(), 'sessions') },
    projectPaths: new Set((await listFolders().catch(() => [])).map((project) => project.path)),
  }))
  server.register('deleteProject', (args) => {
    const [projectPath] = args
    return deleteProject(projectPath)
  })
  server.register('untrackProject', (args, ctx) => {
    const [projectPath] = args
    const { principal } = ctx
    if (principal?.kind === 'org-member' && removeMemberProject(principal.userId, projectPath)) return
    if (projectsVisibleTo(principal, [{ path: projectPath }]).length === 0) {
      throw new Error('This project is outside your projects folder')
    }
    return untrackProject(projectPath)
  })
}
