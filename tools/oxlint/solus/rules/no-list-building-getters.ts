import { relative, sep } from 'node:path'

import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'

const checkedRoots = [
  'packages/workspace-ui/src/',
  'apps/desktop/src/renderer/',
  'apps/client/src/',
]

const listMethods = new Set([
  'map',
  'filter',
  'flatMap',
  'flat',
  'reduce',
  'sort',
  'toSorted',
  'toReversed',
  'push',
])

const listFactories = new Set([
  'Array.from',
  'Object.entries',
  'Object.fromEntries',
  'Object.keys',
  'Object.values',
])

const collections = new Set(['Map', 'Set', 'SvelteMap', 'SvelteSet'])

const allowedGetters = new Set([
  'packages/workspace-ui/src/components/conversation/lib/add-machine-card.svelte.ts#rowKeys',
  'packages/workspace-ui/src/components/fleet/discover.store.svelte.ts#found',
  'packages/workspace-ui/src/components/onboarding/cloud-onboarding.store.svelte.ts#machines',
  'packages/workspace-ui/src/components/onboarding/cloud-onboarding.store.svelte.ts#projectRepositories',
  'packages/workspace-ui/src/components/onboarding/onboarding.store.svelte.ts#copyFacts',
  'packages/workspace-ui/src/components/onboarding/onboarding.store.svelte.ts#failed',
  'packages/workspace-ui/src/components/onboarding/onboarding.store.svelte.ts#landingProjectPath',
  'packages/workspace-ui/src/components/onboarding/onboarding.store.svelte.ts#readyAgents',
  'packages/workspace-ui/src/components/onboarding/onboarding.store.svelte.ts#working',
  'packages/workspace-ui/src/components/pr-review/lib/pr-review.store.svelte.ts#unresolvedCount',
  'packages/workspace-ui/src/components/project-panel/commit-composer/lib/commit-composer.svelte.ts#selectedPaths',
  'packages/workspace-ui/src/components/project-panel/commit-composer/lib/commit-composer.svelte.ts#visibleSelectedCount',
  'packages/workspace-ui/src/components/projects/lib/root-picker.svelte.ts#hosts',
  'packages/workspace-ui/src/components/settings/lib/mcp-command.svelte.ts#dropsSavedNames',
  'packages/workspace-ui/src/components/settings/lib/mcp-command.svelte.ts#envNames',
  'packages/workspace-ui/src/components/settings/skill-add/skill-add-flow.svelte.ts#selectedSkills',
  'packages/workspace-ui/src/contexts/apps/apps.store.svelte.ts#isLoading',
  'packages/workspace-ui/src/contexts/apps/apps.store.svelte.ts#rows',
  'packages/workspace-ui/src/contexts/automations/automations.store.svelte.ts#visibleItems',
  'packages/workspace-ui/src/contexts/connections/managed-hosts.store.svelte.ts#organizationId',
  'packages/workspace-ui/src/contexts/connections/servers.store.svelte.ts#unreadHosts',
  'packages/workspace-ui/src/contexts/mcp/mcp-found.svelte.ts#notAdded',
  'packages/workspace-ui/src/contexts/mcp/mcp-found.svelte.ts#problems',
  'packages/workspace-ui/src/contexts/notifications/notification-hub.store.svelte.ts#filter',
  'packages/workspace-ui/src/contexts/notifications/notification-hub.store.svelte.ts#hasMore',
  'packages/workspace-ui/src/contexts/notifications/notification-hub.store.svelte.ts#sourceList',
  'packages/workspace-ui/src/contexts/prs/pr-guides.store.svelte.ts#status',
  'packages/workspace-ui/src/contexts/prs/project-prs.svelte.ts#openPrs',
  'packages/workspace-ui/src/contexts/prs/prs.store.svelte.ts#all',
  'packages/workspace-ui/src/contexts/running-servers/port-forwards.store.svelte.ts#rows',
  'packages/workspace-ui/src/contexts/running-servers/running-servers.store.svelte.ts#stores',
  'packages/workspace-ui/src/contexts/seats/agent-profile-local.store.svelte.ts#entryCount',
  'packages/workspace-ui/src/contexts/tasks/tasks.store.svelte.ts#knownLabels',
  'packages/workspace-ui/src/contexts/updates/host-updates.store.svelte.ts#installableUpdates',
  'packages/workspace-ui/src/contexts/works/work-reviews.store.svelte.ts#inbox',
  'packages/workspace-ui/src/contexts/works/works.store.svelte.ts#visibleWorks',
  'packages/workspace-ui/src/contexts/workspace/routing/router.store.svelte.ts#persistedStrips',
  'packages/workspace-ui/src/contexts/workspace/routing/router.store.svelte.ts#storedSurfaces',
  'packages/workspace-ui/src/contexts/workspace/session-drafts.svelte.ts#composingDraftIds',
  'packages/workspace-ui/src/contexts/workspace/session-drafts.svelte.ts#sessionDraftsSnapshot',
  'packages/workspace-ui/src/contexts/workspace/session-list.store.svelte.ts#views',
  'packages/workspace-ui/src/contexts/workspace/session-sidebar.store.svelte.ts#parkedSessionTabIds',
  'packages/workspace-ui/src/contexts/workspace/session-windows/session-windows.svelte.ts#all',
  'packages/workspace-ui/src/contexts/workspace/workspace.context.svelte.ts#openProjectScopeRoots',
  'packages/workspace-ui/src/contexts/workspace/workspace.context.svelte.ts#openProjects',
])

function repositoryPath(cwd: string, filename: string): string {
  return relative(cwd, filename).split(sep).join('/')
}

function isCheckedFile(path: string): boolean {
  return path.endsWith('.svelte.ts') && checkedRoots.some((root) => path.startsWith(root))
}

function getterAround(node: ESTree.Node): ESTree.MethodDefinition | null {
  let current: ESTree.Node | null = node
  while (current && current.type !== 'Program') {
    if (current.type === 'MethodDefinition') return current.kind === 'get' ? current : null
    if (current.type === 'PropertyDefinition') return null
    current = current.parent
  }
  return null
}

function getterName(getter: ESTree.MethodDefinition): string {
  if (getter.key.type === 'Identifier') return getter.key.name
  return getter.key.type === 'PrivateIdentifier' ? `#${getter.key.name}` : 'list'
}

function buildsList(node: ESTree.CallExpression): boolean {
  const { callee } = node
  if (callee.type !== 'MemberExpression' || callee.computed || callee.property.type !== 'Identifier') return false
  if (callee.object.type === 'Identifier' && listFactories.has(`${callee.object.name}.${callee.property.name}`)) return true
  return listMethods.has(callee.property.name)
}

export const noListBuildingGettersRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow getters in reactive classes that build a list again on each read.',
    },
    messages: {
      listBuildingGetter:
        'The getter "{{name}}" builds its list again on each read, so one read in a loop costs rows × list. Keep the result: readonly {{name}} = $derived(...). If an input is not reactive, use a method with a verb name, so that the caller sees the work.',
    },
  },
  create(context) {
    const path = repositoryPath(context.cwd, context.filename)
    if (!isCheckedFile(path)) return {}
    const reported = new Set<ESTree.MethodDefinition>()

    function report(node: ESTree.Node): void {
      const getter = getterAround(node)
      if (!getter || reported.has(getter)) return
      reported.add(getter)
      const name = getterName(getter)
      if (allowedGetters.has(`${path}#${name}`)) return
      context.report({ node: getter.key, messageId: 'listBuildingGetter', data: { name } })
    }

    return {
      CallExpression(node) {
        if (buildsList(node)) report(node)
      },
      NewExpression(node) {
        if (node.callee.type === 'Identifier' && collections.has(node.callee.name)) report(node)
      },
      SpreadElement(node) {
        if (node.parent.type === 'ArrayExpression') report(node)
      },
    }
  },
})
