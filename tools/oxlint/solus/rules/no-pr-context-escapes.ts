import { relative, sep } from 'node:path'

import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'







const prContextRoot = 'packages/workspace-ui/src/contexts/prs/'


const checkedRoots = [
  'packages/workspace-ui/src/',
  'apps/desktop/src/renderer/',
  'apps/client/src/',
]

const prFactRpcs = new Set([
  'prList',
  'prListProjects',
  'prNeedsReview',
  'prGetOverview',
  'prGetDetail',
  'prChangedFiles',
  'prListCommits',
  'prGetStack',
  'prListComments',
  'prListThreads',
  'prListReviewers',
  'prListReviewerCandidates',
  'prInterdiff',
  'prChecks',
  'prGuideMetadata',
  'prUpdate',
  'prUpdateLifecycle',
  'prMerge',
  'prRequestReviewers',
  'prRemoveRequestedReviewer',
  'prReplyThread',
  'prResolveThread',
  'prUnresolveThread',
  'prAddIssueComment',
  'prDeleteIssueComment',
  'prSubmitReview',
  'prGenerateGuides',
  'prInvalidate',
])




const prRecordTypes = new Set(['PullRequest'])

const searchResultFiles = new Set([
  'apps/desktop/src/renderer/shell/desktop-palette.svelte.ts',
  'packages/workspace-ui/src/components/editor/unified-autocomplete/reference-index.svelte.ts',
])

function repositoryPath(cwd: string, filename: string): string {
  return relative(cwd, filename).split(sep).join('/')
}

function isCheckedFile(path: string): boolean {
  if (path.startsWith(prContextRoot)) return false
  return checkedRoots.some((root) => path.startsWith(root))
}

function namesPrFactType(node: ESTree.Node | null | undefined): boolean {
  if (!node) return false
  switch (node.type) {
    case 'TSTypeReference':
      if (node.typeName.type === 'Identifier' && prRecordTypes.has(node.typeName.name)) return true
      return (node.typeArguments?.params ?? []).some(namesPrFactType)
    case 'TSUnionType':
    case 'TSIntersectionType':
      return node.types.some(namesPrFactType)
    case 'TSArrayType':
      return namesPrFactType(node.elementType)
    default:
      return false
  }
}

function isPrRuneState(node: ESTree.CallExpression): boolean {
  if (node.callee.type !== 'Identifier') return false
  if (node.callee.name !== '$state' && node.callee.name !== '$derived') return false
  return (node.typeArguments?.params ?? []).some(namesPrFactType)
}

function subscribedTopic(node: ESTree.CallExpression): string | null {
  const [topic] = node.arguments
  if (!topic || topic.type !== 'Literal' || typeof topic.value !== 'string') return null
  return topic.value.startsWith('pr.') ? topic.value : null
}

export const noPrContextEscapesRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Read and change pull requests through the pull request context, so every surface shows one answer.',
    },
    messages: {
      factRpc:
        'Do not call {{name}} here. Get the pull request from the context — prsStore.get(api, serverId, ctx).get(number) — and call it there, so what this returns reaches the index every surface reads.',
      localPrState:
        'Do not hold a pull request in local state. Read it from the pull request context, so a change landing on another surface reaches this one.',
      prEvent:
        'Do not subscribe to {{topic}} here. The pull request context holds the one subscription and applies the event to its index.',
    },
  },
  create(context) {
    const path = repositoryPath(context.cwd, context.filename)
    if (!isCheckedFile(path)) return {}
    const mayHoldSearchResults = searchResultFiles.has(path)

    return {
      CallExpression(node) {
        const topic = subscribedTopic(node)
        if (topic) {
          context.report({ node, messageId: 'prEvent', data: { topic } })
          return
        }

        if (!mayHoldSearchResults && isPrRuneState(node)) {
          context.report({ node, messageId: 'localPrState' })
          return
        }

        const callee = node.callee
        if (callee.type !== 'MemberExpression' || callee.computed) return
        if (callee.property.type !== 'Identifier') return
        if (!prFactRpcs.has(callee.property.name)) return
        context.report({ node, messageId: 'factRpc', data: { name: callee.property.name } })
      },

      VariableDeclarator(node) {
        if (mayHoldSearchResults) return
        if (!node.init || node.init.type !== 'CallExpression') return
        if (node.init.callee.type !== 'Identifier' || node.init.callee.name !== '$state') return
        if (!namesPrFactType(node.id.typeAnnotation?.typeAnnotation)) return
        context.report({ node, messageId: 'localPrState' })
      },
    }
  },
})
