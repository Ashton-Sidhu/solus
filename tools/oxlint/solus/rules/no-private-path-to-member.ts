import { relative, sep } from 'node:path'

import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'




const guardedRoot = 'packages/server/src/'

const privateRoots = new Set(['dataDir', 'solusDir'])
const launchCalls = new Set(['launchProcess', 'launchedProcess'])

const knownFiles = new Map<string, string>()

function repositoryPath(cwd: string, filename: string): string {
  return relative(cwd, filename).split(sep).join('/')
}

function calleeName(node: ESTree.CallExpression): string | null {
  if (node.callee.type === 'Identifier') return node.callee.name
  if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier') return node.callee.property.name
  return null
}

function isText(node: ESTree.TemplateLiteral): boolean {
  return node.quasis.some((quasi) => /\s/.test(quasi.value.cooked ?? quasi.value.raw))
}

function reach(node: ESTree.Node): 'text' | 'launch' | null {
  let current = node
  while (current.parent && current.parent.type !== 'Program') {
    const parent = current.parent
    if (parent.type === 'TemplateLiteral' && isText(parent)) return 'text'
    if (parent.type === 'CallExpression' && parent.callee !== current && launchCalls.has(calleeName(parent) ?? '')) return 'launch'
    if (parent.type === 'FunctionDeclaration' || parent.type === 'FunctionExpression' || parent.type === 'ArrowFunctionExpression') return null
    current = parent
  }
  return null
}

export const noPrivatePathToMemberRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Do not hand a path in the server\'s data folder to a member: their agent cannot open it.',
    },
    messages: {
      text: 'This puts a path in the server\'s data folder ({{root}}()) into text an agent reads. On a managed host the member\'s agent cannot open it. Hand the file over from /data/shared or the member\'s own folders (docs/plans/member-isolation.md §5).',
      launch: 'This passes a path in the server\'s data folder ({{root}}()) to a process started for a person. On a managed host it runs as the member, who cannot open it (docs/plans/member-isolation.md §5).',
    },
  },
  create(context) {
    const path = repositoryPath(context.cwd, context.filename)
    if (!path.startsWith(guardedRoot) || knownFiles.has(path)) return {}
    return {
      CallExpression(node) {
        const root = calleeName(node)
        if (!root || node.callee.type !== 'Identifier' || !privateRoots.has(root)) return
        const where = reach(node)
        if (where) context.report({ node, messageId: where, data: { root } })
      },
    }
  },
})
