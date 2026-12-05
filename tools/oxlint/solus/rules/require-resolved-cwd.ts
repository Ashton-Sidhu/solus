import { relative, sep } from 'node:path'

import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'




const guardedRoots = ['packages/server/src/execution/agents/', 'packages/server/src/integrations/stdio-process.ts']

const resolverName = 'resolveHomePath'

const trustedCalls = new Set([resolverName, 'homedir', 'tmpdir', 'join', 'resolve'])

function repositoryPath(cwd: string, filename: string): string {
  return relative(cwd, filename).split(sep).join('/')
}

function calleeName(node: ESTree.Node): string | null {
  if (node.type !== 'CallExpression') return null
  if (node.callee.type === 'Identifier') return node.callee.name
  if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier') {
    return node.callee.property.name
  }
  return null
}

function isLogCall(node: ESTree.Node): boolean {
  if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return false
  const { object, property } = node.callee
  if (property.type !== 'Identifier') return false
  if (!['info', 'warn', 'error', 'debug', 'trace'].includes(property.name)) return false
  return object.type === 'Identifier' && /^_?log$/.test(object.name)
}

function isSchema(node: ESTree.Node): boolean {
  let current: ESTree.Node = node
  for (;;) {
    if (current.type === 'CallExpression') { current = current.callee; continue }
    if (current.type === 'MemberExpression') { current = current.object; continue }
    return current.type === 'Identifier' && current.name === 'z'
  }
}

function isResolved(value: ESTree.Node): boolean {
  if (value.type === 'Literal') return true
  if (value.type === 'TemplateLiteral') return true
  if (isSchema(value)) return true
  const called = calleeName(value)
  return called !== null && trustedCalls.has(called)
}

export const requireResolvedCwdRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Pass agent working directories through resolveHomePath so an unexpanded "~" never reaches spawn.',
    },
    messages: {
      unresolvedCwd:
        'Wrap this cwd in {{resolver}}(). The renderer sends "~" when no directory is known yet, and spawn reads it as a literal directory — the ENOENT surfaces as "the native binary exists but failed to launch".',
    },
  },
  create(context) {
    const path = repositoryPath(context.cwd, context.filename)
    if (!guardedRoots.some((root) => path.startsWith(root))) return {}

    const logPayloads: Array<[number, number]> = []
    const resolvedLocals = new Set<string>()

    return {
      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier' || !node.init) return
        if (isResolved(node.init)) resolvedLocals.add(node.id.name)
      },
      CallExpression(node) {
        if (calleeName(node) === null || !isLogCall(node)) return
        for (const argument of node.arguments) {
          if (argument.type === 'ObjectExpression') logPayloads.push([argument.start, argument.end])
        }
      },
      Property(node) {
        if (logPayloads.some(([start, end]) => node.start >= start && node.end <= end)) return
        if (node.computed || node.key.type !== 'Identifier' || node.key.name !== 'cwd') return
        if (node.value.type === 'AssignmentPattern' || node.value.type === 'ObjectPattern') return
        if (node.shorthand && node.value.type === 'Identifier' && resolvedLocals.has(node.value.name)) return
        if (isResolved(node.value)) return
        context.report({
          node: node.value,
          messageId: 'unresolvedCwd',
          data: { resolver: resolverName },
        })
      },
    }
  },
})
