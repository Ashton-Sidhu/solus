import { z } from 'zod'
import type { TaskProviderData, TaskProviderEvent } from '@solus/contracts/task-data'
import type { IssueEpic, IssuePriority } from '@solus/contracts/task-types'
import { adfBodySchema, adfToMarkdown, type markdownToAdf } from '../../../atlassian/adf'
import { jiraStatusCategory } from '../status-category'
import type { ProviderComment, ProviderTask } from './types'


export const PRIORITY_TO_JIRA = {
  urgent: 'Highest',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
} satisfies Record<IssuePriority, string>

export function priorityFromJira(name: string | undefined): IssuePriority | undefined {
  if (!name) return undefined
  if (/highest|blocker/i.test(name)) return 'urgent'
  if (/high|critical/i.test(name)) return 'high'
  if (/medium|major|normal/i.test(name)) return 'medium'
  if (/low|lowest|minor|trivial/i.test(name)) return 'low'
  return undefined
}

const statusSchema = z.object({
  id: z.string(),
  name: z.string(),
  statusCategory: z.object({ key: z.string() }),
})

export const commentSchema = z.object({
  id: z.string(),
  author: z.object({ displayName: z.string().nullish() }).nullish(),
  body: adfBodySchema,
  created: z.string(),
  jsdPublic: z.boolean().nullish(),
})

const projectSchema = z.object({ projectTypeKey: z.string().min(1).nullish() })
export const issueProjectSchema = z.object({
  key: z.string(),
  fields: z.object({ project: projectSchema.nullish() }),
})

export const serviceDeskCommentSchema = z.object({
  id: z.string(),
  author: z.object({ displayName: z.string().nullish() }).nullish(),
  body: z.string(),
  public: z.boolean(),
  created: z.object({ iso8601: z.string() }),
})

export const issueSchema = z.object({
  id: z.string(),
  key: z.string(),
  fields: z.object({
    summary: z.string().nullish(),
    project: projectSchema.nullish(),
    description: adfBodySchema,
    created: z.string().nullish(),
    updated: z.string(),
    labels: z.array(z.string()).nullish(),
    status: statusSchema,
    priority: z.object({ name: z.string() }).nullish(),
    assignee: z.object({
      accountId: z.string().nullish(),
      displayName: z.string().nullish(),
      avatarUrls: z.record(z.string(), z.string()).nullish(),
    }).nullish(),
    reporter: z.object({
      displayName: z.string().nullish(),
      avatarUrls: z.record(z.string(), z.string()).nullish(),
    }).nullish(),
    parent: z.object({
      key: z.string(),
      fields: z.object({ summary: z.string().nullish() }).nullish(),
    }).nullish(),
    comment: z.object({
      total: z.number().nullish(),
      comments: z.array(commentSchema),
    }).nullish(),
  }),
})

export type JiraIssue = z.infer<typeof issueSchema>

export const searchSchema = z.object({
  issues: z.array(issueSchema),
  nextPageToken: z.string().nullish(),
  isLast: z.boolean().nullish(),
})
const transitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  to: statusSchema,
})
export const transitionsSchema = z.object({ transitions: z.array(transitionSchema) })
export type JiraTransitionTarget = z.infer<typeof statusSchema>

const changeSchema = z.object({
  id: z.string(),
  created: z.string(),
  author: z.object({ displayName: z.string() }).nullish(),
  items: z.array(z.object({ field: z.string(), fromString: z.string().nullish(), toString: z.string().nullish() })),
})

export const issueDetailSchema = issueSchema.extend({
  changelog: z.object({ total: z.number(), histories: z.array(changeSchema) }).nullish(),
  transitions: z.array(transitionSchema).nullish(),
})
export const ISSUE_DETAIL_EXPAND = 'changelog,transitions'

export const changelogPageSchema = z.object({
  startAt: z.number(),
  total: z.number(),
  values: z.array(changeSchema),
})

export const JIRA_PROVIDER_CAPABILITIES: TaskProviderData['capabilities'] = {
  history: true, reactions: false, multipleAssignees: false, templates: false,
}

export function changeEvents(changes: Array<z.infer<typeof changeSchema>>): TaskProviderEvent[] {
  return changes.flatMap((change) => change.items.map((item, index) => ({
    id: `${change.id}:${index}`,
    at: Date.parse(change.created),
    actor: change.author?.displayName ?? null,
    text: `changed ${item.field} from “${item.fromString ?? 'none'}” to “${item.toString ?? 'none'}”`,
  })))
}

export const createdIssueSchema = z.object({ id: z.string(), key: z.string() })
export const epicIssueSchema = z.object({
  fields: z.object({ summary: z.string().nullish(), description: adfBodySchema }),
})
export const issueTypesSchema = z.object({
  issueTypes: z.array(z.object({ id: z.string(), name: z.string(), subtask: z.boolean().nullish() })),
})

export const attachmentsSchema = z.array(z.object({
  id: z.string(),
  filename: z.string(),
  content: z.string(),
}))

export const projectStatusesSchema = z.array(z.object({ statuses: z.array(statusSchema) }))

export const siteStatusesSchema = z.array(z.object({
  id: z.string(),
  statusCategory: z.object({ key: z.string() }),
}))

export const boardSchema = z.object({
  name: z.string(),
  location: z.object({ projectKey: z.string().nullish() }).nullish(),
})
export const boardConfigurationSchema = z.object({
  columnConfig: z.object({
    columns: z.array(z.object({
      name: z.string(),
      statuses: z.array(z.object({ id: z.string() })).nullish(),
    })),
  }),
})
export const boardIssuesSchema = z.object({
  issues: z.array(issueSchema),
  total: z.number().nullish(),
})

export const IGNORED_RESPONSE = z.unknown()

export const ISSUE_FIELDS = 'summary,description,status,labels,priority,assignee,reporter,created,updated,comment,parent,project'

export const LIST_FIELDS = ['summary', 'description', 'status', 'labels', 'priority', 'assignee', 'reporter', 'created', 'updated', 'parent', 'project']

export interface JiraFieldUpdate {
  summary?: string
  description?: ReturnType<typeof markdownToAdf>
  labels?: string[]
  priority?: { name: string } | null
}

export interface JiraSearchBody {
  jql: string
  maxResults: number
  fields: string[]
  nextPageToken?: string
}

export function escapeJql(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function textClause(query: string): string {
  const text = escapeJql(query.trim())
  return `(summary ~ "${text}" OR key = "${text}")`
}

export function browseUrl(siteUrl: string | null, key: string): string | null {
  return siteUrl ? `${siteUrl}/browse/${key}` : null
}

export function parentEpic(issue: JiraIssue, siteUrl: string | null): IssueEpic | undefined {
  const parent = issue.fields.parent
  if (!parent) return undefined
  return {
    provider: 'jira',
    externalId: parent.key,
    url: browseUrl(siteUrl, parent.key) ?? '',
    title: parent.fields?.summary ?? parent.key,
    body: '',
  }
}

function issueAssignees(person: JiraIssue['fields']['assignee']) {
  const login = person?.displayName ?? person?.accountId
  return login && person ? [{
    login, accountId: person.accountId ?? undefined, avatarUrl: person.avatarUrls?.['48x48'],
  }] : []
}

export function issueToTask(issue: JiraIssue, cloudId: string, siteUrl: string | null): ProviderTask {
  const { fields } = issue
  const assignees = issueAssignees(fields.assignee)
  const projectType = fields.project?.projectTypeKey
  const created = fields.created ? Date.parse(fields.created) : NaN
  return {
    ref: { provider: 'jira', cloudId, id: issue.id },
    kind: 'issue',
    reference: issue.key,
    url: browseUrl(siteUrl, issue.key),
    title: fields.summary ?? issue.key,
    body: adfToMarkdown(fields.description),
    state: { name: fields.status.name, category: jiraStatusCategory(fields.status.statusCategory.key) },
    stateId: fields.status.id,
    assignees,
    assignee: assignees[0]?.login,
    assigneeAvatarUrl: assignees[0]?.avatarUrl,
    ...(fields.reporter?.displayName && {
      author: { login: fields.reporter.displayName, avatarUrl: fields.reporter.avatarUrls?.['48x48'] },
    }),
    commentCount: fields.comment ? (fields.comment.total ?? fields.comment.comments.length) : undefined,
    labels: fields.labels ?? [],
    priority: priorityFromJira(fields.priority?.name),
    epic: parentEpic(issue, siteUrl),
    writableFields: ['title', 'body', 'labels', 'assignee', 'priority'],
    home: {
      provider: 'jira', cloudId, key: issue.key,
      ...(projectType && { commentAudiences: projectType === 'service_desk' }),
    },
    createdAt: Number.isNaN(created) ? undefined : created,
    updatedAt: Date.parse(fields.updated) || 0,
  }
}

export function commentFromJira(comment: z.infer<typeof commentSchema>): ProviderComment {
  return {
    id: comment.id,
    author: comment.author?.displayName ?? null,
    body: adfToMarkdown(comment.body),
    ...(typeof comment.jsdPublic === 'boolean' && { audience: comment.jsdPublic ? 'public' : 'internal' }),
    createdAt: Date.parse(comment.created) || 0,
  }
}
