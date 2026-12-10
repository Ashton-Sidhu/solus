import { appendFile } from 'fs/promises'
import { z } from 'zod'
import path from 'path'
import type { SessionRuntime } from '../../execution/session-runtime'
import { popularSkills, previewSkill, readInstalledSkill, searchSkills, installSkill, listInstalledSkills, listSourceSkills, removeSkill } from '../../skills/skills-provider'
import type { MemberSkillHomes } from '../../skills/skills-cli'
import type { SkillProgress } from '../../skills/source-skills'
import type { HostEventPublisher } from '../events/host-event-publisher'
import type { SeatStore } from '../../execution/seats/seat-manager'
import { projectScopeOf } from '@solus/contracts/types'
import { expandHome } from '../../files/host-path'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { createLogger } from '../../logger'
import type { HandlerCtx, SolusServer } from '../server'
import { seatFor } from '../../admission/actor'

const log = createLogger('main', 'skills-handlers')
const UPDATE_AGENT_FILES_COMMAND = '/update-agent-files'

function agentFilesDirectory(scope: string): string {
  if (!scope || scope === NEW_CHAT_DIRECTORY) throw new Error('Send a first prompt before you update agent files')
  return expandHome(scope)
}

async function appendInstructionFile(filePath: string, text: string): Promise<void> {
  await appendFile(filePath, `\n${text.endsWith('\n') ? text : `${text}\n`}`, 'utf-8')
}

function memberSkillHomes(ctx: HandlerCtx, seats: SeatStore): MemberSkillHomes | undefined {
  if (ctx.principal.kind !== 'org-member') return undefined
  const seat = seatFor(ctx.actor)
  if (seat.kind !== 'user') return undefined
  return {
    claudeHome: seats.homeFor(seat, 'claude-code'),
    codexHome: seats.homeFor(seat, 'codex'),
    antigravityHome: seats.homeFor(seat, 'antigravity'),
  }
}

const operationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)
export const githubTokenSchema = z.string().max(300).nullish().transform((token) => token ?? undefined)

function progressFor(events: HostEventPublisher, ctx: HandlerCtx, operationId: string | undefined): SkillProgress {
  const clientId = ctx.clientId
  const parsed = operationIdSchema.safeParse(operationId)
  if (!clientId || !parsed.success) return () => {}
  return (event) => { void events.publish(clientId, 'skills.progressed', { operationId: parsed.data, ...event }) }
}

export function registerSkillsHandlers(server: SolusServer, deps: { sessionRuntime: SessionRuntime; seats: SeatStore; events: HostEventPublisher }): void {
  server.register('skillsList', (_args, ctx) => listInstalledSkills(memberSkillHomes(ctx, deps.seats)))

  server.register('skillsRead', ([path], ctx) => readInstalledSkill(z.string().max(4096).parse(path), memberSkillHomes(ctx, deps.seats)))

  server.register('skillsRemove', async ([name], ctx) => {
    const result = await removeSkill(name, memberSkillHomes(ctx, deps.seats))
    if (result.ok) await deps.sessionRuntime.history.refreshPluginCommands()
    return result
  })

  server.register('skillsSearch', (args) => {
    const [query] = args
    return searchSkills(query)
  })

  server.register('skillsFromSource', ([source, operationId, githubToken], ctx) =>
    listSourceSkills(z.string().max(2000).parse(source), progressFor(deps.events, ctx, operationId), githubTokenSchema.parse(githubToken)))

  server.register('skillsPopular', () => popularSkills())

  server.register('skillsPreview', ([id, url, githubToken]) =>
    previewSkill(z.string().max(500).parse(id), z.string().max(2000).parse(url), githubTokenSchema.parse(githubToken)))

  server.register('skillsInstall', async (args, ctx) => {
    const [id, operationId, githubToken] = args
    const progress = progressFor(deps.events, ctx, operationId)
    const agents = deps.sessionRuntime.getBackendIds()
    progress({ phase: 'installing', agents })
    const result = await installSkill(id, agents, memberSkillHomes(ctx, deps.seats), githubTokenSchema.parse(githubToken))
    if (result.ok) {
      progress({ phase: 'finishing' })
      await deps.sessionRuntime.history.refreshPluginCommands()
    }
    return result
  })

  server.register('updateAgentFiles', async (args) => {
    const [ctx, text] = args
    if (!text) return { success: false, err: 'No content provided' }

    const cwd = agentFilesDirectory(projectScopeOf(ctx.session))
    const targets = [path.join(cwd, 'AGENTS.md')]
    if (deps.sessionRuntime.getBackendIds().includes('claude-code')) {
      targets.push(path.join(cwd, 'CLAUDE.md'))
    }

    try {
      await Promise.all(targets.map((target) => appendInstructionFile(target, text)))
      log.info('agent_files_updated', { command: UPDATE_AGENT_FILES_COMMAND, fileCount: targets.length, cwd })
      return { success: true, files: targets }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn('agent_files_update_failed', { command: UPDATE_AGENT_FILES_COMMAND, error: message })
      return { success: false, err: message }
    }
  })
}
