import { z } from 'zod'
import { readFile } from 'node:fs/promises'
import type { IssueRef, IssueStatusCategory } from '@solus/contracts/task-sources'
import type { IssueAssigneeCandidate, IssueCommentAudience, IssueEpic, IssueUpdatePatch } from '@solus/contracts/task-types'
import { adfToMarkdown, markdownToAdf } from '../../../atlassian/adf'
import { createLogger } from '../../../logger'
import { storedAssetPath } from '../../assets/asset-paths'
import { publishedAssetUrl, recordAssetPublication } from '../../receipts/operation-receipts'
import { jiraStatusCategory } from '../status-category'
import { assetReferencesIn, withPublishedAssets, type AssetReference } from '../task-assets'
import {
  attachmentsSchema,
  commentFromJira,
  commentSchema,
  createdIssueSchema,
  epicIssueSchema,
  changeEvents,
  IGNORED_RESPONSE,
  ISSUE_DETAIL_EXPAND,
  ISSUE_FIELDS,
  issueDetailSchema,
  issueProjectSchema,
  issueToTask,
  JIRA_PROVIDER_CAPABILITIES,
  issueTypesSchema,
  parentEpic,
  PRIORITY_TO_JIRA,
  serviceDeskCommentSchema,
  transitionsSchema,
  type JiraFieldUpdate,
  type JiraIssue,
  type JiraTransitionTarget,
} from './jira-model'
import { requestedSingleAssignee } from './single-assignee'
import type {
  JiraTransition,
  JiraTransport,
  ProviderComment,
  ProviderTask,
  ProviderTaskDetails,
  TaskDraft,
  TaskHome,
  TaskProviderAdapter,
} from './types'

const log = createLogger('main', 'jira-task-provider')

type JiraHome = Extract<TaskHome, { provider: 'jira' }>

function jiraHome(home: TaskHome): JiraHome {
  if (home.provider !== 'jira') throw new Error(`The Jira task provider cannot write to a ${home.provider} task.`)
  return home
}

const peopleSchema = z.array(z.object({
  accountId: z.string(),
  displayName: z.string(),
  avatarUrls: z.record(z.string(), z.string()).optional(),
}))

export async function searchJiraAssignees(jira: JiraTransport, cloudId: string, projectKeys: string[], query: string) {
  const people = await jira.request({
    cloudId, path: '/rest/api/3/user/assignable/multiProjectSearch',
    query: { projectKeys: projectKeys.join(','), query },
  }, peopleSchema)
  return people.map(assigneeCandidate)
}

function assigneeCandidate(person: z.infer<typeof peopleSchema>[number]): IssueAssigneeCandidate {
  return { accountId: person.accountId, login: person.displayName, avatarUrl: person.avatarUrls?.['48x48'] }
}

// Jira applies maxResults before it removes the people who cannot be assigned, and reads at most 1000 people.
const ASSIGNABLE_PEOPLE_READ = '1000'
const MAX_ASSIGNEE_CANDIDATES = 100

async function assignablePeople(
  jira: JiraTransport,
  home: JiraHome,
  match: { query: string; maxResults: string } | { accountId: string },
): Promise<IssueAssigneeCandidate[]> {
  const people = await jira.request(
    { cloudId: home.cloudId, path: '/rest/api/3/user/assignable/search', query: { issueKey: home.key, ...match } },
    peopleSchema,
  )
  return people.map(assigneeCandidate)
}

async function assignJiraIssue(jira: JiraTransport, home: JiraHome, accountId: string | null): Promise<IssueAssigneeCandidate[]> {
  const person = accountId === null
    ? null
    : (await assignablePeople(jira, home, { accountId })).find((candidate) => candidate.accountId === accountId)
  if (person === undefined) throw new Error(`This person cannot be assigned to ${home.key} in Jira.`)
  await jira.request(
    { cloudId: home.cloudId, method: 'PUT', path: `${issuePath(home.key)}/assignee`, body: { accountId } },
    IGNORED_RESPONSE,
  )
  return person ? [person] : []
}

function issuePath(idOrKey: string): string {
  return `/rest/api/3/issue/${encodeURIComponent(idOrKey)}`
}

async function readEpic(
  jira: JiraTransport,
  cloudId: string,
  issue: JiraIssue,
  siteUrl: string | null,
): Promise<IssueEpic | undefined> {
  const named = parentEpic(issue, siteUrl)
  if (!named) return undefined
  try {
    const epic = await jira.request(
      { cloudId, path: issuePath(named.externalId), query: { fields: 'summary,description' } },
      epicIssueSchema,
    )
    return { ...named, title: epic.fields.summary ?? named.title, body: adfToMarkdown(epic.fields.description) }
  } catch (error) {
    log.warn('jira_epic_read_failed', {
      issueKey: issue.key,
      epicKey: named.externalId,
      error: error instanceof Error ? error.message : String(error),
    })
    return named
  }
}

export async function readJiraTask(jira: JiraTransport, cloudId: string, idOrKey: string): Promise<ProviderTaskDetails> {
  const issue = await jira.request(
    { cloudId, path: issuePath(idOrKey), query: { fields: ISSUE_FIELDS, expand: ISSUE_DETAIL_EXPAND } },
    issueDetailSchema,
  )
  const siteUrl = await jira.siteUrl(cloudId)
  const comments = issue.fields.comment?.comments ?? []
  const commentsTruncated = (issue.fields.comment?.total ?? 0) > comments.length
  const task = issueToTask(issue, cloudId, siteUrl)
  const changes = issue.changelog?.histories ?? []
  return {
    task: {
      ...task,
      epic: await readEpic(jira, cloudId, issue, siteUrl),
      home: {
        ...jiraHome(task.home),
        ...(issue.transitions && { transitions: issue.transitions.map(({ id, to }) => ({ id, to })) }),
      },
    },
    comments: comments.map(commentFromJira),
    commentsTruncated,
    providerMetadata: {
      author: null,
      assignees: task.assignees ?? [],
      commentsTruncated,
      reactions: [],
      pullRequests: [],
      events: changeEvents(changes),
      historyCursor: issue.changelog && issue.changelog.total > changes.length ? '0' : null,
      capabilities: JIRA_PROVIDER_CAPABILITIES,
      unavailableReason: 'Jira supports one assignee and has no issue reactions.',
    },
  }
}

export function movedJiraTask(current: ProviderTask, to: JiraTransition['to']): ProviderTask {
  const task = structuredClone(current)
  task.state = { name: to.name, category: jiraStatusCategory(to.statusCategory.key) }
  task.stateId = to.id
  const home = jiraHome(task.home)
  task.home = {
    provider: 'jira', cloudId: home.cloudId, key: home.key,
    ...(home.commentAudiences !== undefined && { commentAudiences: home.commentAudiences }),
  }
  task.updatedAt = Date.now()
  return task
}

export async function transitionJiraIssue(
  jira: JiraTransport,
  home: JiraHome,
  accepts: (to: JiraTransitionTarget) => boolean,
  targetName: string,
): Promise<JiraTransition['to']> {
  const path = `${issuePath(home.key)}/transitions`
  const read = async () => (await jira.request({ cloudId: home.cloudId, path }, transitionsSchema)).transitions
  const legal = home.transitions?.find((transition) => accepts(transition.to))
    ?? (await read()).find((transition) => accepts(transition.to))
  if (!legal) {
    throw new Error(
      `No Jira transition from ${home.key}'s current status reaches ${targetName}. Adjust the workflow or move the issue in Jira.`,
    )
  }
  await jira.request(
    { cloudId: home.cloudId, method: 'POST', path, body: { transition: { id: legal.id } } },
    IGNORED_RESPONSE,
  )
  return legal.to
}

export async function createJiraTask(
  jira: JiraTransport,
  input: { cloudId: string; projectKey: string; draft: TaskDraft; statusIds: string[] | null; columnName: string },
): Promise<ProviderTask> {
  const { cloudId, projectKey, draft, statusIds } = input
  if (draft.assignees?.length || draft.assignee || draft.dueDate) {
    throw new Error('Solus cannot set the assignee or the due date of a Jira issue. Set them in Jira.')
  }
  const { issueTypes } = await jira.request(
    { cloudId, path: `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes` },
    issueTypesSchema,
  )
  const issueType = issueTypes.find((type) => !type.subtask)
  if (!issueType) throw new Error(`Jira project ${projectKey} has no issue type Solus can create.`)

  const fields: JiraFieldUpdate & { project: { key: string }; issuetype: { id: string } } = {
    project: { key: projectKey },
    issuetype: { id: issueType.id },
    summary: draft.title,
  }
  if (draft.body !== undefined) fields.description = markdownToAdf(draft.body)
  if (draft.labels?.length) fields.labels = draft.labels
  if (draft.priority) fields.priority = { name: PRIORITY_TO_JIRA[draft.priority] }
  const created = await jira.request(
    { cloudId, method: 'POST', path: '/rest/api/3/issue', body: { fields } },
    createdIssueSchema,
  )
  const { task } = await readJiraTask(jira, cloudId, created.key)
  if (!statusIds || (task.stateId && statusIds.includes(task.stateId))) return task
  const to = await transitionJiraIssue(jira, jiraHome(task.home), (status) => statusIds.includes(status.id), input.columnName)
  return movedJiraTask(task, to)
}

const ATTACHMENT_MIME = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'],
  ['pdf', 'application/pdf'],
  ['html', 'text/html'],
  ['mp4', 'video/mp4'],
  ['mov', 'video/quicktime'],
])

function jiraAssetMarkdown(reference: AssetReference, url: string): string {
  return `[${reference.label || reference.assetId}](${url})`
}

export class JiraTaskProvider implements TaskProviderAdapter {
  readonly id = 'jira' as const

  constructor(private readonly jira: JiraTransport) {}

  async fetch(ref: IssueRef): Promise<ProviderTaskDetails> {
    if (ref.provider !== 'jira') throw new Error(`The Jira task provider cannot read a ${ref.provider} task.`)
    return readJiraTask(this.jira, ref.cloudId, ref.id)
  }

  async update(home: TaskHome, patch: IssueUpdatePatch, current: ProviderTask): Promise<ProviderTask> {
    const target = jiraHome(home)
    if (patch.dueDate !== undefined) {
      throw new Error('Solus cannot change the due date of a Jira issue. Change it in Jira.')
    }
    const assignee = requestedSingleAssignee(patch, 'Jira')
    const fields: JiraFieldUpdate = {}
    if (patch.title !== undefined) fields.summary = patch.title
    if (patch.body !== undefined) fields.description = markdownToAdf(patch.body)
    if (patch.labels !== undefined) fields.labels = patch.labels
    if (patch.priority !== undefined) {
      fields.priority = patch.priority ? { name: PRIORITY_TO_JIRA[patch.priority] } : null
    }
    const hasFields = Object.keys(fields).length > 0
    if (!hasFields && assignee === undefined) return current
    const task = structuredClone(current)
    if (assignee !== undefined) {
      task.assignees = await assignJiraIssue(this.jira, target, assignee)
      task.assignee = task.assignees[0]?.login
      task.assigneeAvatarUrl = task.assignees[0]?.avatarUrl
    }
    if (hasFields) {
      await this.jira.request(
        { cloudId: target.cloudId, method: 'PUT', path: issuePath(target.key), body: { fields } },
        IGNORED_RESPONSE,
      )
    }
    if (patch.title !== undefined) task.title = patch.title
    if (patch.body !== undefined) task.body = patch.body
    if (patch.labels !== undefined) task.labels = patch.labels
    if (patch.priority !== undefined) task.priority = patch.priority ?? undefined
    task.updatedAt = Date.now()
    return task
  }

  async setState(home: TaskHome, category: IssueStatusCategory, current: ProviderTask): Promise<ProviderTask> {
    const to = await transitionJiraIssue(
      this.jira,
      jiraHome(home),
      (status) => jiraStatusCategory(status.statusCategory.key) === category,
      category,
    )
    return movedJiraTask(current, to)
  }

  async comment(home: TaskHome, body: string, audience?: IssueCommentAudience): Promise<ProviderComment> {
    const target = jiraHome(home)
    const { cloudId, key } = target
    const issue = await this.jira.request(
      { cloudId, path: issuePath(key), query: { fields: 'project' } },
      issueProjectSchema,
    )
    const projectType = issue.fields.project?.projectTypeKey
    if (!projectType) throw new Error('Jira did not report the project type. Open the issue in Jira to comment.')
    if (projectType === 'service_desk') {
      if (audience !== 'internal' && audience !== 'public') {
        throw new Error('Choose Internal note or Reply to customer before posting to Jira Service Management.')
      }
      if (assetReferencesIn(body).length) {
        throw new Error('Remove the Solus attachment, or add it to the comment in Jira Service Management.')
      }
      const comment = await this.jira.request(
        {
          cloudId, method: 'POST', path: `/rest/servicedeskapi/request/${encodeURIComponent(issue.key)}/comment`,
          body: { body, public: audience === 'public' },
        },
        serviceDeskCommentSchema,
      )
      return {
        id: comment.id,
        author: comment.author?.displayName ?? null,
        body: comment.body,
        createdAt: Date.parse(comment.created.iso8601) || 0,
        audience: comment.public ? 'public' : 'internal',
      }
    }
    if (audience !== undefined) throw new Error('This Jira issue does not support comment audiences.')
    const published = await this.publishAssets({ ...target, key: issue.key }, body)
    const comment = await this.jira.request(
      { cloudId, method: 'POST', path: `${issuePath(issue.key)}/comment`, body: { body: markdownToAdf(published) } },
      commentSchema,
    )
    return commentFromJira(comment)
  }

  async assignees(home: TaskHome, query = ''): Promise<IssueAssigneeCandidate[]> {
    const people = await assignablePeople(this.jira, jiraHome(home), { query, maxResults: ASSIGNABLE_PEOPLE_READ })
    return people.slice(0, MAX_ASSIGNEE_CANDIDATES)
  }

  unpublishableAssets(home: TaskHome, _body: string): AssetReference[] {
    jiraHome(home)
    return []
  }

  async publishAssets(home: TaskHome, body: string): Promise<string> {
    const { cloudId, key } = jiraHome(home)
    const references = assetReferencesIn(body)
    if (!references.length) return body
    const target = `${cloudId}/${key}`
    const urlByAssetId = new Map<string, string>()
    for (const assetId of new Set(references.map((reference) => reference.assetId))) {
      const published = await publishedAssetUrl(assetId, this.id, target)
      if (published) {
        urlByAssetId.set(assetId, published)
        continue
      }
      const url = await this.uploadAttachment(cloudId, key, assetId)
      await recordAssetPublication(assetId, this.id, target, url)
      urlByAssetId.set(assetId, url)
    }
    return withPublishedAssets(body, urlByAssetId, jiraAssetMarkdown)
  }

  private async uploadAttachment(cloudId: string, key: string, assetId: string): Promise<string> {
    const bytes = await readFile(storedAssetPath(assetId))
    if (!bytes.length) throw new Error(`Attachment ${assetId} is empty.`)
    const extension = assetId.split('.').pop() ?? ''
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: ATTACHMENT_MIME.get(extension) ?? 'application/octet-stream' }), assetId)
    const attachments = await this.jira.request(
      { cloudId, method: 'POST', path: `${issuePath(key)}/attachments`, body: form },
      attachmentsSchema,
    )
    const url = attachments[0]?.content
    if (!url) throw new Error(`Jira attached ${assetId} but returned no content URL.`)
    return url
  }

  async remove(home: TaskHome): Promise<void> {
    jiraHome(home)
    throw new Error('A Jira issue cannot be deleted from Solus.')
  }
}
