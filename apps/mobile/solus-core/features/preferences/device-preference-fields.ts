import { LINKED_PR_SORTS, type LinkedPrSort } from '@solus/client-core/linked-pr-sort'
import { readHostDisplay, type HostDisplay } from '@solus/client-core/host-display'
import { readHostLoadDismissals, type HostLoadDismissal } from '@solus/client-core/host-load-notice'
import { z } from 'zod'
import { readSearchQueryHistory } from '@solus/client-core/session-search-history'
import type { TaskInvolvement } from '@solus/contracts/task-data'
import type { IssueAssigneeFilter, IssueSort, IssueStateFilter } from '../issues/lib/issue-list'
import { PullRequestListPreferencesSchema, type PullRequestListPreferences } from '../workspace/list-preferences'
import type { DevicePreferenceField } from './device-preferences'

const strings = z.array(z.string())

export const navigationTabOrderPreference: DevicePreferenceField<readonly string[]> = { key: 'navigationTabOrder', schema: strings }
export const hiddenNavigationTabsPreference: DevicePreferenceField<readonly string[]> = { key: 'hiddenNavigationTabs', schema: strings }

export type SharedSlotTab = 'pullRequests' | 'issues'
export const sharedSlotTabPreference: DevicePreferenceField<SharedSlotTab> = {
  key: 'sharedSlotTab',
  schema: z.enum(['pullRequests', 'issues']),
}

export const themeModePreference: DevicePreferenceField<'system' | 'light' | 'dark'> = {
  key: 'themeMode',
  schema: z.enum(['system', 'light', 'dark']),
}

export interface ThemeIds {
  readonly light: string
  readonly dark: string
}
export const themeIdsPreference: DevicePreferenceField<ThemeIds> = {
  key: 'themeIds',
  schema: z.object({ light: z.string(), dark: z.string() }),
}

export const androidNavigationStylePreference: DevicePreferenceField<'one-ui' | 'material'> = {
  key: 'androidNavigationStyle',
  schema: z.enum(['one-ui', 'material']),
}

export const baseFontSizePreference: DevicePreferenceField<number> = { key: 'baseFontSize', schema: z.number() }
export const fontIdPreference: DevicePreferenceField<'system' | 'dm-sans'> = { key: 'fontId', schema: z.enum(['system', 'dm-sans']) }
export const monoFontIdPreference: DevicePreferenceField<'system' | 'meslo'> = { key: 'monoFontId', schema: z.enum(['system', 'meslo']) }
export const terminalFontSizePreference: DevicePreferenceField<number | null> = { key: 'terminalFontSize', schema: z.number().nullable() }
export const codeFontSizePreference: DevicePreferenceField<number | null> = { key: 'codeFontSize', schema: z.number().nullable() }
export const codeWordBreakPreference: DevicePreferenceField<boolean> = { key: 'codeWordBreak', schema: z.boolean() }
export const mathRenderingEnabledPreference: DevicePreferenceField<boolean> = { key: 'mathRenderingEnabled', schema: z.boolean() }
export const crashReportsEnabledPreference: DevicePreferenceField<boolean> = { key: 'crashReportsEnabled', schema: z.boolean() }

export const hostDisplayPreference: DevicePreferenceField<HostDisplay> = {
  key: 'hostDisplay',
  schema: z.unknown().transform(readHostDisplay),
}
export const hostLoadDismissalsPreference: DevicePreferenceField<readonly HostLoadDismissal[]> = {
  key: 'hostLoadDismissals',
  schema: z.unknown().transform(readHostLoadDismissals),
}

export const resizeImageAttachmentsPreference: DevicePreferenceField<boolean> = { key: 'resizeImageAttachments', schema: z.boolean() }

export const composerEnterBehaviorPreference: DevicePreferenceField<'send' | 'newline'> = {
  key: 'composerEnterBehavior',
  schema: z.enum(['send', 'newline']),
}

export const followUpBehaviorPreference: DevicePreferenceField<'queue' | 'steer'> = {
  key: 'followUpBehavior',
  schema: z.enum(['queue', 'steer']),
}

export const languagePreference: DevicePreferenceField<string> = { key: 'language', schema: z.string() }

export const rawAudioPreference: DevicePreferenceField<boolean> = { key: 'rawAudio', schema: z.boolean() }

const microphoneKind = z.enum(['wired', 'bluetooth', 'builtIn', 'carPlay'])
const microphoneEntry = z.union([
  z.object({ kind: microphoneKind, uid: z.string(), name: z.string() }),
  z.object({ kind: microphoneKind }).strict(),
])
export const microphonesPreference: DevicePreferenceField<readonly z.infer<typeof microphoneEntry>[]> = {
  key: 'microphones',
  schema: z.array(z.unknown()).transform((entries) => entries.flatMap((entry) => {
    const parsed = microphoneEntry.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })),
}

export type ProjectGroupingMode = 'repository' | 'repository_path' | 'separate'
export const projectGroupingModePreference: DevicePreferenceField<ProjectGroupingMode> = {
  key: 'projectGroupingMode',
  schema: z.enum(['repository', 'repository_path', 'separate']),
}

export type ToolCallVisibility = 'showAll' | 'hideSuccessful' | 'hideAll'
export const toolCallVisibilityPreference: DevicePreferenceField<ToolCallVisibility> = {
  key: 'toolCallVisibility',
  schema: z.enum(['showAll', 'hideSuccessful', 'hideAll']),
}

export type SessionRowLayout = Readonly<Record<string, readonly string[]>>
export const sessionRowLayoutPreference: DevicePreferenceField<SessionRowLayout> = {
  key: 'threadRowLayout',
  schema: z.record(z.string(), strings),
}

export const workingShelfEnabledPreference: DevicePreferenceField<boolean> = { key: 'workingShelfEnabled', schema: z.boolean() }
export const useLastProjectForNewSessionsPreference: DevicePreferenceField<boolean> = {
  key: 'useLastProjectForNewThreads',
  schema: z.boolean(),
}

export type SessionSearchHistory = Readonly<Record<string, readonly string[]>>
export const sessionSearchHistoryPreference: DevicePreferenceField<SessionSearchHistory> = {
  key: 'threadSearchHistory',
  schema: z.record(z.string(), z.array(z.unknown())).transform((history) =>
    Object.fromEntries(Object.entries(history).map(([scope, queries]) => [scope, readSearchQueryHistory(queries)])),
  ),
}

export interface SessionListFilters {
  readonly hostId: string | null
  readonly folderKey: string | null
}
export const sessionListFiltersPreference: DevicePreferenceField<SessionListFilters> = {
  key: 'sessionListFilters',
  schema: z.object({ hostId: z.string().nullable(), folderKey: z.string().nullable() }),
}

export interface LastSessionFolder {
  readonly hostId: string
  readonly folderPath: string
}
export const lastSessionFolderPreference: DevicePreferenceField<LastSessionFolder> = {
  key: 'lastSessionFolder',
  schema: z.object({ hostId: z.string().min(1), folderPath: z.string().min(1) }),
}

const routeKey = z.string().optional()
const workspaceSelectionsSchema = z.object({
  threads: z.object({ environmentId: z.string().min(1), threadId: z.string().min(1), key: routeKey }).optional(),
  pullRequests: z.object({
    environmentId: z.string().min(1),
    projectId: z.string(),
    repository: z.string(),
    number: z.number(),
    host: z.string().optional(),
    key: routeKey,
  }).optional(),
  issues: z.object({
    environmentId: z.string().min(1),
    projectId: z.string(),
    tracker: z.string(),
    host: z.string().optional(),
    scope: z.string(),
    issueKey: z.string(),
    key: routeKey,
  }).optional(),
  settings: z.string().optional(),
  settingsKey: routeKey,
  threadsDraft: z.object({ key: z.string(), params: z.unknown() }).optional(),
})
export type WorkspaceSelections = Readonly<z.infer<typeof workspaceSelectionsSchema>>
export const workspaceSelectionsPreference: DevicePreferenceField<WorkspaceSelections> = {
  key: 'workspaceSelections',
  schema: workspaceSelectionsSchema,
}

export interface RecentSessionShortcut {
  readonly hostId: string
  readonly sessionId: string
  readonly title: string
}
export const recentSessionShortcutsPreference: DevicePreferenceField<readonly RecentSessionShortcut[]> = {
  key: 'recentSessionShortcuts',
  schema: z.array(z.object({ hostId: z.string().min(1), sessionId: z.string().min(1), title: z.string() })),
}

function validItems<T>(item: z.ZodType<T>): z.ZodType<readonly T[]> {
  return z.array(z.unknown()).transform((items) => items.flatMap((entry) => {
    const parsed = item.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  }))
}

const savedViewIdentity = { id: z.string().min(1), name: z.string().min(1) }

export interface PullRequestSavedViewScope {
  readonly query: string
  readonly list: PullRequestListPreferences
  readonly projectId: string | null
}
export type PullRequestSavedView = PullRequestSavedViewScope & { readonly id: string; readonly name: string }
export const linkedPrSortPreference: DevicePreferenceField<LinkedPrSort> = {
  key: 'linkedPrSort',
  schema: z.enum(LINKED_PR_SORTS),
}

export const pullRequestSavedViewsPreference: DevicePreferenceField<readonly PullRequestSavedView[]> = {
  key: 'savedPullRequestViews',
  schema: validItems(z.object({
    ...savedViewIdentity,
    query: z.string(),
    list: PullRequestListPreferencesSchema,
    projectId: z.string().nullable(),
  })),
}

export interface IssueSavedViewScope {
  readonly query: string
  readonly state: IssueStateFilter
  readonly involvement: TaskInvolvement
  readonly sort: IssueSort
  readonly labels: readonly string[]
  readonly assignee: IssueAssigneeFilter | null
}
export type IssueSavedView = IssueSavedViewScope & { readonly id: string; readonly name: string }
export const issueSavedViewsPreference: DevicePreferenceField<readonly IssueSavedView[]> = {
  key: 'savedIssueViews',
  schema: validItems(z.object({
    ...savedViewIdentity,
    query: z.string(),
    state: z.enum(['open', 'closed', 'all']),
    involvement: z.enum(['all', 'authored', 'assigned', 'mentioned']),
    sort: z.enum(['updated', 'created']),
    labels: z.array(z.string()),
    assignee: z.object({ login: z.string(), name: z.string().nullable() }).nullable(),
  })),
}

export const pullRequestShowResolvedPreference: DevicePreferenceField<boolean> = { key: 'pullRequestShowResolved', schema: z.boolean() }

export const snoozedShelfExpandedPreference: DevicePreferenceField<boolean> = { key: 'threadListSnoozedShelfExpanded', schema: z.boolean() }
export const settledShelfExpandedPreference: DevicePreferenceField<boolean> = { key: 'threadListSettledShelfExpanded', schema: z.boolean() }
export const workingShelfExpandedPreference: DevicePreferenceField<boolean> = { key: 'threadListWorkingShelfExpanded', schema: z.boolean() }
