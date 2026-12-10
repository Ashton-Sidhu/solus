import type { ProjectMcpServer, ProjectSetup } from '@solus/contracts/shared-projects'
import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import { projectsStore } from '../../../contexts/projects/projects.store.svelte'
import { addToYourIssues, type IssueSourceSettings } from '../../tasks/sources/lib/save-task-sources.svelte'

export class ProjectSetupSaves {
  #last: Promise<unknown> = Promise.resolve()

  constructor(private readonly projectId: string) {}

  save(change: (setup: ProjectSetup) => Partial<ProjectSetup>): Promise<string | null> {
    const saved = this.#last.then(() => this.#send(change))
    this.#last = saved
    return saved
  }

  addServer(server: ProjectMcpServer): Promise<string | null> {
    return this.save(({ mcpServers }) => ({ mcpServers: [...mcpServers, server] }))
  }

  async addSource(source: IssueSource, settings: IssueSourceSettings): Promise<string | null> {
    const added = $state.snapshot(source)
    const sourceKey = issueSourceKey(added)
    const refusal = await this.save(({ taskSources }) => (taskSources.some((held) => issueSourceKey(held) === sourceKey) ? {} : { taskSources: [...taskSources, added] }))
    if (!refusal) addToYourIssues(settings, added)
    return refusal
  }

  async #send(change: (setup: ProjectSetup) => Partial<ProjectSetup>): Promise<string | null> {
    const item = projectsStore.itemOf(this.projectId)
    if (!item) return 'This project is not in your list now.'
    const setup = $state.snapshot(item.setup)
    try {
      const answer = await projectsStore.save(item, { setup: { ...setup, ...change(setup) } })
      return answer.kind === 'conflict' ? answer.text : null
    } catch (error) {
      return error instanceof Error ? error.message : 'Solus could not save the change.'
    }
  }
}
