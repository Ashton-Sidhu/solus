import { z } from 'zod'
import type { IssueColumn, IssueEpic, IssueField, IssuePriority, IssueState } from '@solus/contracts/task-types'
import { githubIssueCategory, githubProjectOptionCategory } from '../status-category'
import { MAX_SOURCE_TASKS, type GitHubBoardItem, type ProviderComment, type ProviderTask, type SourceItem } from './types'
import { ISSUE_PROVIDER_FIELDS, ISSUE_REACTION_FIELDS, type GitHubIssueMetadataSelection } from './github-issue-metadata'


export const GITHUB_PAGE_SIZE = 100



const FIELD_VALUES = `
  fieldValues(first: 20) {
    nodes {
      __typename
      ... on ProjectV2ItemFieldDateValue {
        date
        field { ... on ProjectV2FieldCommon { name } }
      }
      ... on ProjectV2ItemFieldSingleSelectValue {
        name
        optionId
        field { ... on ProjectV2FieldCommon { name } }
      }
    }
  }
`


const ISSUE_BASE_FIELDS = `
  id
  number
  title
  body
  state
  url
  createdAt
  updatedAt
  repository { owner { login } name }
  labels(first: 20) { nodes { name } }
  assignees(first: 100) { nodes { login avatarUrl(size: 40) } }
  author { login avatarUrl(size: 40) }
  commentCount: comments { totalCount }
  parent { number title url }
`



const ISSUE_FIELDS = `
  ${ISSUE_BASE_FIELDS}
  projectItems(first: 10) {
    nodes {
      id
      project { id fields(first: 30) { nodes {
        ... on ProjectV2FieldCommon { id name dataType }
        ... on ProjectV2SingleSelectField { options { id name } }
      } } }
      ${FIELD_VALUES}
    }
  }
`

export const PLANNING_STATUSES_FIELDS = `
  planningStatuses(first: 50) { nodes { id name category { key state stateReason } } }
`
const PLANNING_STATUS_FIELDS = `status { id name category { key state stateReason } }`
const ISSUE_STATUS_OPTIONS = `
  viewerCanSetStatus
  repository { ${PLANNING_STATUSES_FIELDS} }
`

const DRAFT_FIELDS = `
  id
  title
  body
  createdAt
  updatedAt
  assignees(first: 100) { nodes { login avatarUrl(size: 40) } }
`

export interface IssueQueries {
  listIssues: string
  issueByNumber: string
  issueDetailsByNumber: string
  taskNode: string
  taskNodeWithMetadata: string
}

function issueQueries(issueFields: string, draftFields: string, withStatus = false): IssueQueries {
  const row = withStatus ? `${issueFields} ${PLANNING_STATUS_FIELDS}` : issueFields
  const detail = withStatus ? `${row} ${ISSUE_STATUS_OPTIONS}` : row
  return {
    listIssues: listIssuesQuery(row, withStatus ? PLANNING_STATUSES_FIELDS : ''),
    issueByNumber: issueByNumberQuery(detail),
    issueDetailsByNumber: issueByNumberQuery(detail, ISSUE_DETAIL_METADATA),
    taskNode: taskNodeQuery(detail, draftFields),
    taskNodeWithMetadata: taskNodeQuery(detail, draftFields, ISSUE_DETAIL_METADATA),
  }
}

const listIssuesQuery = (issueFields: string, repositoryFields: string) => `
  query($owner: String!, $repo: String!, $states: [IssueState!], $cursor: String, $first: Int!) {
    repository(owner: $owner, name: $repo) {
      ${repositoryFields}
      issues(
        first: $first
        after: $cursor
        states: $states
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        pageInfo { hasNextPage endCursor }
        nodes { ${issueFields} }
      }
    }
  }
`

const issueComments = (reactions = '') => `
  comments(last: 100) {
    totalCount
    nodes { id author { login } body createdAt ${reactions} }
  }
`
const ISSUE_DETAIL_METADATA = `
  ${issueComments(ISSUE_REACTION_FIELDS)}
  ${ISSUE_PROVIDER_FIELDS}
`

const issueByNumberQuery = (issueFields: string, comments = '') => `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      issue(number: $number) {
        ${issueFields}
        parent { body }
        ${comments}
      }
    }
  }
`

const taskNodeQuery = (issueFields: string, draftFields: string, details = issueComments()) => `
  query($id: ID!) {
    node(id: $id) {
      __typename
      ... on Issue {
        ${issueFields}
        parent { body }
        ${details}
      }
${draftFields}
    }
  }
`

const DRAFT_NODE_FIELDS = `
      ... on DraftIssue {
        ${DRAFT_FIELDS}
        projectV2Items(first: 1) {
          nodes {
            id
            project { id }
            ${FIELD_VALUES}
          }
        }
      }
`

export const ISSUE_QUERIES = issueQueries(ISSUE_FIELDS, DRAFT_NODE_FIELDS)
export const PLAIN_ISSUE_QUERIES = issueQueries(ISSUE_BASE_FIELDS, '')
export const ISSUE_STATUS_QUERIES = issueQueries(ISSUE_FIELDS, DRAFT_NODE_FIELDS, true)
export const PLAIN_ISSUE_STATUS_QUERIES = issueQueries(ISSUE_BASE_FIELDS, '', true)

export const SEARCH_ISSUES_WITH_STATUS = `
  query($query: String!) {
    search(query: $query, type: ISSUE, first: 100) {
      nodes { ... on Issue { ${ISSUE_BASE_FIELDS} ${PLANNING_STATUS_FIELDS} } }
    }
  }
`

export const DRAFT_ITEM_QUERY = `
  query($itemId: ID!) {
    node(id: $itemId) {
      ... on ProjectV2Item {
        id
        project { id }
        ${FIELD_VALUES}
        content { ... on DraftIssue { ${DRAFT_FIELDS} } }
      }
    }
  }
`

const projectQuery = (issueFields: string) => `
  query($owner: String!, $number: Int!, $cursor: String, $first: Int!) {
    repositoryOwner(login: $owner) {
      ... on ProjectV2Owner {
        projectV2(number: $number) {
          id
          title
          fields(first: 50) {
            nodes {
              __typename
              ... on ProjectV2FieldCommon { id name dataType }
              ... on ProjectV2SingleSelectField { options { id name } }
            }
          }
          items(first: $first, after: $cursor) {
            totalCount
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              ${FIELD_VALUES}
              content {
                __typename
                ... on Issue { ${issueFields} }
                ... on DraftIssue { ${DRAFT_FIELDS} }
              }
            }
          }
        }
      }
    }
  }
`

export const PROJECT_QUERY = projectQuery(ISSUE_FIELDS)
export const PROJECT_STATUS_QUERY = projectQuery(`${ISSUE_FIELDS} ${PLANNING_STATUS_FIELDS}`)

export const USER_ID_QUERY = `
  query($login: String!) {
    user(login: $login) { id }
  }
`

export const SET_PROJECT_FIELD_MUTATION = `
  mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $value: ProjectV2FieldValue!) {
    updateProjectV2ItemFieldValue(
      input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: $value }
    ) { projectV2Item { id } }
  }
`

export const ADD_DRAFT_MUTATION = `
  mutation($projectId: ID!, $title: String!, $body: String, $assigneeIds: [ID!]) {
    addProjectV2DraftIssue(
      input: { projectId: $projectId, title: $title, body: $body, assigneeIds: $assigneeIds }
    ) {
      projectItem {
        id
        content { ... on DraftIssue { ${DRAFT_FIELDS} } }
      }
    }
  }
`

export const UPDATE_DRAFT_MUTATION = `
  mutation($draftIssueId: ID!, $title: String, $body: String, $assigneeIds: [ID!]) {
    updateProjectV2DraftIssue(
      input: { draftIssueId: $draftIssueId, title: $title, body: $body, assigneeIds: $assigneeIds }
    ) { draftIssue { ${DRAFT_FIELDS} } }
  }
`

export const DELETE_ITEM_MUTATION = `
  mutation($projectId: ID!, $itemId: ID!) {
    deleteProjectV2Item(input: { projectId: $projectId, itemId: $itemId }) { deletedItemId }
  }
`


export interface FieldValueNode {
  __typename: string
  date?: string | null
  name?: string | null
  optionId?: string | null
  field?: { name?: string | null } | null
}

interface FieldValues {
  nodes: Array<FieldValueNode | null>
}

export interface ProjectFieldNode {
  __typename?: string
  id?: string
  name?: string
  dataType?: string
  options?: Array<{ id: string; name: string }>
}

export interface IssueProjectItemNode {
  id: string
  project: { id: string; fields: { nodes: Array<ProjectFieldNode | null> } }
  fieldValues: FieldValues
}

interface AssigneeNodes {
  nodes: Array<{ login: string; avatarUrl: string }>
}

export interface CommentNode {
  id: string
  author: { login: string } | null
  body: string
  createdAt: string
}

export interface PlanningStatus {
  id: string
  name: string
  category: { key: string; state: 'OPEN' | 'CLOSED'; stateReason: string | null }
}

export interface PlanningStatuses {
  planningStatuses?: { nodes: Array<PlanningStatus | null> | null } | null
}

export function planningStatusesOf(repository: PlanningStatuses): PlanningStatus[] {
  return repository.planningStatuses?.nodes?.filter((status) => status !== null) ?? []
}

export function planningColumn(status: PlanningStatus): IssueColumn {
  return {
    id: status.id,
    name: status.name,
    category: status.category.state === 'CLOSED' ? 'done' : status.category.key === 'started' ? 'active' : 'open',
  }
}

export interface IssueNode extends GitHubIssueMetadataSelection {
  id: string
  number: number
  title: string
  body: string | null
  state: 'OPEN' | 'CLOSED'
  url: string
  createdAt: string
  updatedAt: string
  repository: { owner: { login: string }; name: string } & PlanningStatuses
  status?: PlanningStatus | null
  viewerCanSetStatus?: boolean
  labels: { nodes: Array<{ name: string }> }
  assignees: AssigneeNodes
  author?: { login: string; avatarUrl?: string } | null
  commentCount?: { totalCount: number }
  parent: { number: number; title: string; url: string; body?: string | null } | null
  projectItems?: { nodes: Array<IssueProjectItemNode | null> }
  comments?: { totalCount: number; nodes: CommentNode[] }
}

export interface DraftNode {
  id: string
  title: string
  body: string | null
  createdAt: string
  updatedAt: string
  assignees: AssigneeNodes
}

export interface DraftItemNode {
  id: string
  project: { id: string }
  fieldValues: FieldValues
}

export interface ListIssuesResponse {
  repository: PlanningStatuses & {
    issues: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null }
      nodes: IssueNode[]
    }
  }
}

export interface IssueByNumberResponse {
  repository: { issue: IssueNode | null } | null
}

export interface TaskNodeResponse {
  node:
    | ({ __typename: 'Issue' } & IssueNode)
    | ({ __typename: 'DraftIssue'; projectV2Items: { nodes: Array<DraftItemNode | null> } } & DraftNode)
    | { __typename: 'PullRequest' }
    | null
}

export interface DraftItemResponse {
  node: (DraftItemNode & { content: Partial<DraftNode> | null }) | null
}

export type ProjectItemContent =
  | ({ __typename: 'Issue' } & IssueNode)
  | ({ __typename: 'DraftIssue' } & DraftNode)
  | { __typename: 'PullRequest' }

export interface ProjectItemNode {
  id: string
  fieldValues: FieldValues
  content: ProjectItemContent | null
}

export interface ProjectResponse {
  repositoryOwner: {
    projectV2?: {
      id: string
      title: string
      fields: { nodes: Array<ProjectFieldNode | null> }
      items: {
        totalCount: number
        pageInfo: { hasNextPage: boolean; endCursor: string | null }
        nodes: Array<ProjectItemNode | null>
      }
    } | null
  } | null
}

export interface UserIdResponse {
  user: { id: string } | null
}

export interface AddDraftResponse {
  addProjectV2DraftIssue: { projectItem: { id: string; content: DraftNode } }
}

export interface UpdateDraftResponse {
  updateProjectV2DraftIssue: { draftIssue: DraftNode }
}

export interface RestIssue {
  node_id: string
  number: number
  title: string
  body?: string | null
  state: string
  html_url: string
  labels: Array<string | { name?: string | null }>
  assignees?: Array<{ login: string; avatar_url: string }> | null
  assignee?: { login: string; avatar_url: string } | null
  user?: { login: string; avatar_url: string } | null
  comments?: number
  created_at: string
  updated_at: string
}



export const DUE_FIELD_RE = /due|target|end|ship/i


const PRIORITY_LABELS: Array<{ priority: IssuePriority; match: RegExp }> = [
  { priority: 'urgent', match: /^(priority\s*[:/-]?\s*)?(urgent|critical|p0)$/i },
  { priority: 'high', match: /^(priority\s*[:/-]?\s*)?(high|p1)$/i },
  { priority: 'medium', match: /^(priority\s*[:/-]?\s*)?(medium|med|p2)$/i },
  { priority: 'low', match: /^(priority\s*[:/-]?\s*)?(low|p3)$/i },
]

export function priorityFromLabels(labels: string[]): IssuePriority | undefined {
  for (const { priority, match } of PRIORITY_LABELS) {
    if (labels.some((label) => match.test(label.trim()))) return priority
  }
  return undefined
}

export function priorityFromOption(name: string): IssuePriority | undefined {
  return priorityFromLabels([name])
}

function presentNodes<Node>(nodes: Array<Node | null>): Node[] {
  return nodes.flatMap((node) => (node ? [node] : []))
}

export function statusValueOf(fieldValues: FieldValues): { optionId: string; name: string } | null {
  for (const value of presentNodes(fieldValues.nodes)) {
    if (
      value.__typename === 'ProjectV2ItemFieldSingleSelectValue'
      && value.field?.name?.toLowerCase() === 'status'
      && value.optionId
      && value.name
    ) {
      return { optionId: value.optionId, name: value.name }
    }
  }
  return null
}

function readProjectFields(items: IssueProjectItemNode[]) {
  let priority: IssuePriority | undefined
  let namedDue: string | undefined
  let anyDue: string | undefined
  for (const item of items) {
    for (const value of presentNodes(item.fieldValues.nodes)) {
      if (value.__typename === 'ProjectV2ItemFieldSingleSelectValue' && value.name) {
        if (value.field?.name?.toLowerCase() === 'priority' && priority === undefined) {
          priority = priorityFromOption(value.name)
        }
      } else if (value.__typename === 'ProjectV2ItemFieldDateValue' && value.date) {
        if (anyDue === undefined) anyDue = value.date
        if (namedDue === undefined && DUE_FIELD_RE.test(value.field?.name ?? '')) namedDue = value.date
      }
    }
  }
  return { priority, dueDate: namedDue ?? anyDue }
}

export function projectItemsOf(node: IssueNode): IssueProjectItemNode[] {
  return node.projectItems ? presentNodes(node.projectItems.nodes) : []
}

export function boardItemsOf(items: IssueProjectItemNode[]): GitHubBoardItem[] {
  return items.map((item) => {
    const board: GitHubBoardItem = { projectId: item.project.id, itemId: item.id }
    let namedDue: string | undefined
    for (const field of presentNodes(item.project.fields.nodes)) {
      if (!field.id || !field.name) continue
      if (field.dataType === 'SINGLE_SELECT' && field.name.toLowerCase() === 'priority' && !board.priority) {
        board.priority = { fieldId: field.id, options: field.options ?? [] }
      } else if (field.dataType === 'DATE') {
        board.dueFieldId ??= field.id
        if (!namedDue && DUE_FIELD_RE.test(field.name)) namedDue = field.id
      }
    }
    if (namedDue) board.dueFieldId = namedDue
    return board
  })
}

function issueWritableFields(items: IssueProjectItemNode[]): IssueField[] {
  const fields = items.flatMap((item) => presentNodes(item.project.fields.nodes))
  const writable: IssueField[] = ['title', 'body', 'labels', 'assignee']
  if (fields.some((field) => field.dataType === 'SINGLE_SELECT' && field.name?.toLowerCase() === 'priority')) {
    writable.push('priority')
  }
  if (fields.some((field) => field.dataType === 'DATE')) writable.push('dueDate')
  return writable
}


export function issueState(state: 'OPEN' | 'CLOSED'): IssueState {
  return { name: state === 'CLOSED' ? 'Closed' : 'Open', category: githubIssueCategory(state) }
}

function issueEpic(parent: NonNullable<IssueNode['parent']>): IssueEpic {
  return {
    provider: 'github',
    externalId: String(parent.number),
    url: parent.url,
    title: parent.title,
    body: parent.body ?? '',
  }
}

export function issueToTask(node: IssueNode): ProviderTask {
  const labels = node.labels.nodes.map((label) => label.name)
  const owner = node.repository.owner.login
  const repo = node.repository.name
  const items = projectItemsOf(node)
  const onBoard = items.length > 0
  const planning = readProjectFields(items)
  const assignee = node.assignees.nodes[0]
  return {
    ref: { provider: 'github', id: node.id },
    kind: 'issue',
    reference: `${owner}/${repo}#${node.number}`,
    url: node.url,
    title: node.title,
    body: node.body ?? '',
    state: node.status ? planningState(node.status) : issueState(node.state),
    stateId: node.status?.id,
    assignees: node.assignees.nodes,
    assignee: assignee?.login,
    assigneeAvatarUrl: assignee?.avatarUrl,
    ...(node.author && { author: { login: node.author.login, avatarUrl: node.author.avatarUrl } }),
    commentCount: node.commentCount?.totalCount,
    labels,
    priority: onBoard ? planning.priority : priorityFromLabels(labels),
    dueDate: planning.dueDate,
    epic: node.parent ? issueEpic(node.parent) : undefined,
    writableFields: issueWritableFields(items),
    home: {
      provider: 'github', kind: 'issue', owner, repo, number: node.number,
      ...(node.projectItems && { boardItems: boardItemsOf(items) }),
      ...(node.viewerCanSetStatus !== undefined && { canSetStatus: node.viewerCanSetStatus }),
    },
    createdAt: Date.parse(node.createdAt) || undefined,
    updatedAt: Date.parse(node.updatedAt) || 0,
  }
}

export function draftToTask(
  draft: DraftNode,
  item: { projectId: string; itemId: string; statusName: string | null },
): ProviderTask {
  const assignee = draft.assignees.nodes[0]
  return {
    ref: { provider: 'github', id: draft.id },
    kind: 'draft',
    url: null,
    title: draft.title,
    body: draft.body ?? '',
    state: {
      name: item.statusName ?? 'No status',
      category: item.statusName ? githubProjectOptionCategory(item.statusName) : 'open',
    },
    assignees: draft.assignees.nodes,
    assignee: assignee?.login,
    assigneeAvatarUrl: assignee?.avatarUrl,
    labels: [],
    writableFields: ['title', 'body', 'assignee'],
    home: { provider: 'github', kind: 'draft', projectId: item.projectId, itemId: item.itemId },
    createdAt: Date.parse(draft.createdAt) || undefined,
    updatedAt: Date.parse(draft.updatedAt) || 0,
  }
}

const restLabelNameSchema = z.union([
  z.string(),
  z.object({ name: z.string().nullish() }).transform((label) => label.name ?? ''),
])

const ISSUE_URL_RE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/issues\/\d+/

export function restIssueToTask(issue: RestIssue, repository: { owner: string; repo: string }): ProviderTask {
  const [, owner = repository.owner, repo = repository.repo] = ISSUE_URL_RE.exec(issue.html_url) ?? []
  const labels = issue.labels.map((label) => restLabelNameSchema.parse(label)).filter(Boolean)
  return {
    ref: { provider: 'github', id: issue.node_id },
    kind: 'issue',
    reference: `${owner}/${repo}#${issue.number}`,
    url: issue.html_url,
    title: issue.title,
    body: issue.body ?? '',
    state: issueState(issue.state === 'closed' ? 'CLOSED' : 'OPEN'),
    assignees: (issue.assignees ?? (issue.assignee ? [issue.assignee] : [])).map((person) => ({ login: person.login, avatarUrl: person.avatar_url })),
    assignee: issue.assignee?.login,
    assigneeAvatarUrl: issue.assignee?.avatar_url,
    ...(issue.user && { author: { login: issue.user.login, avatarUrl: issue.user.avatar_url } }),
    commentCount: issue.comments,
    labels,
    priority: priorityFromLabels(labels),
    writableFields: ['title', 'body', 'labels', 'assignee'],
    home: { provider: 'github', kind: 'issue', owner, repo, number: issue.number },
    createdAt: Date.parse(issue.created_at) || undefined,
    updatedAt: Date.parse(issue.updated_at) || 0,
  }
}

export function commentFromNode(comment: CommentNode): ProviderComment {
  return {
    id: comment.id,
    author: comment.author?.login ?? null,
    body: comment.body,
    createdAt: Date.parse(comment.createdAt) || 0,
  }
}

export function planningState(status: PlanningStatus): IssueState {
  const { name, category } = planningColumn(status)
  return { name, category }
}

export function repoSourceItem(task: ProviderTask, hasPlanningStatuses = !!task.stateId): SourceItem {
  return { task, columnId: hasPlanningStatuses ? task.stateId ?? null : task.state.category === 'done' ? 'closed' : 'open', itemId: null }
}

export function pushToCap(items: SourceItem[], page: SourceItem[]): boolean {
  for (const item of page) {
    if (items.length >= MAX_SOURCE_TASKS) return true
    items.push(item)
  }
  return false
}
