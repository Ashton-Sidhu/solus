import type { ProjectMcpServer, ProjectSetup } from '@solus/contracts/shared-projects'
import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import { projectsStore } from '../../../contexts/projects/projects.store.svelte'
import { editedServers } from './project-mcp-offers'
import { addToYourIssues, type IssueSourceSettings } from '../../tasks/sources/lib/save-task-sources.svelte'

type SetupChange = (setup: ProjectSetup) => Partial<ProjectSetup> | { problem: string }

export class ProjectSetupSaves {
  #last: Promise<unknown> = Promise.resolve()

  constructor(private readonly projectId: string) {}

  save(change: SetupChange): Promise<string | null> {
    const saved = this.#last.then(() => this.#send(change))
    this.#last = saved
    return saved
  }

  addServer(server: ProjectMcpServer): Promise<string | null> {
    return this.save(({ mcpServers }) => ({ mcpServers: [...mcpServers, server] }))
  }

  replaceServer(previous: ProjectMcpServer, server: ProjectMcpServer): Promise<string | null> {
    return this.save(({ mcpServers }) => {
      const check = editedServers(previous, server, mcpServers)
      return 'problem' in check ? check : { mcpServers: check.servers }
    })
  }

  async addSource(source: IssueSource, settings: IssueSourceSettings): Promise<string | null> {
    const added = $state.snapshot(source)
    const sourceKey = issueSourceKey(added)
    const refusal = await this.save(({ taskSources }) => (taskSources.some((held) => issueSourceKey(held) === sourceKey) ? {} : { taskSources: [...taskSources, added] }))
    if (!refusal) addToYourIssues(settings, added)
    return refusal
  }

  async #send(change: SetupChange): Promise<string | null> {
    const item = projectsStore.itemOf(this.projectId)
    if (!item) return 'This project is not in your list now.'
    const setup = $state.snapshot(item.setup)
    const changed = change(setup)
    if ('problem' in changed) return changed.problem
    try {
      const answer = await projectsStore.save(item, { setup: { ...setup, ...changed } })
      return answer.kind === 'conflict' ? answer.text : null
    } catch (error) {
      return error instanceof Error ? error.message : 'Solus could not save the change.'
    }
  }
}
