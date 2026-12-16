import { untrack } from 'svelte'
import { composerSkills, readSkillText, type ComposerSkill } from '@solus/client-core/composer-skills'
import { serverConnections } from '@solus/client-core/server-connections'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import type { AgentId, RunConfig } from '@solus/contracts/types'
import { getWorkspaceContext, hosts, serversStore } from '../../../contexts'
import { projectIdOf, runHost, workingPlace } from '../../../contexts/workspace/run-location'
import { toasts } from '../../../lib/toasts'

const SKILL_TEXT_LIMIT = 120_000

interface SkillTarget {
  length: number
  isCurrent(): boolean
  insert(text: string): void
}

export type ComposerSkills = ReturnType<typeof useComposerSkills>

export function useComposerSkills(owner: () => {
  sourceId: string | undefined
  run: RunConfig | undefined
  provider: AgentId
  folders: readonly string[]
  questionId: string | undefined
  active: boolean
}) {
  const workspace = getWorkspaceContext()
  let available = $state.raw<ComposerSkill[]>([])
  let inserting = $state(false)
  let select: ((skill: ComposerSkill, target: SkillTarget) => Promise<void>) | undefined

  const readyHost = $derived.by(() => {
    const serverId = runHost(owner().run)
    return serverId && serversStore.readinessFor(serverId).readiness === 'ready' ? serverId : null
  })

  function open() {
    const { sourceId, run, provider, active } = owner()
    const serverId = readyHost
    if (!serverId || !sourceId || !run || !active) return
    const me = hosts.get(serverId).me
    if (!me.may('host.use') || !me.may('host.files.read')) return
    const place = workingPlace(run)
    const directory = place?.serverId === serverId ? place.path : NEW_CHAT_DIRECTORY
    const context = untrack(() => $state.snapshot(workspace.ctxFor(sourceId)))
    context.session.provider = provider
    context.session.workingDirectory = directory
    context.session.projectId = projectIdOf(run)
    context.session.organizationId = serversStore.activeOrganizationId ?? undefined
    const api = serverConnections.apiFor(serverId)
    const connection = serverConnections.connectionFor(serverId)
    const generation = connection?.link.sessionGeneration
    let live = true
    const current = () => live && readyHost === serverId && connection === serverConnections.connectionFor(serverId) &&
      connection?.link.sessionGeneration === generation

    void api.getPluginCommands(directory, context).then(commands => {
      if (current()) available = composerSkills(commands)
    }).catch(() => {
      if (current()) toasts.error('Could not load skills from this host.')
    })

    select = async (skill, target) => {
      if (inserting || !current() || !available.includes(skill) || !target.isCurrent()) return
      inserting = true
      try {
        const text = await readSkillText(api, context, skill)
        if (!current() || !target.isCurrent()) return
        if (!text) toasts.error('Could not read the skill instructions.')
        else if (target.length + text.length > SKILL_TEXT_LIMIT) toasts.error('The skill instructions would make this message too long.')
        else target.insert(text)
      } finally {
        if (live) inserting = false
      }
    }
    return () => {
      live = false
      available = []
      inserting = false
      select = undefined
    }
  }

  return {
    open,
    get available() { return available },
    get inserting() { return inserting },
    get select() { return select },
  }
}
