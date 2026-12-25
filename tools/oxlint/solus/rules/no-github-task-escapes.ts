import { relative, sep } from 'node:path'

import { defineRule } from '@oxlint/plugins'





const taskLayerRoot = 'packages/server/src/data/tasks/'

const boundaryModules = [
  'packages/server/src/data/tasks/providers/',
  'packages/server/src/data/tasks/sources/',
]

const issueRestWrites = new Set([
  'create',
  'update',
  'createComment',
  'updateComment',
  'deleteComment',
  'addLabels',
  'removeLabel',
  'setLabels',
  'lock',
  'unlock',
])

function repositoryPath(cwd: string, filename: string): string {
  return relative(cwd, filename).split(sep).join('/')
}

function isBoundaryModule(path: string): boolean {
  return boundaryModules.some((module) => path.startsWith(module))
}

export const noGithubTaskEscapesRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Write to a GitHub or Jira task through a task adapter, so each write takes one path.',
    },
    messages: {
      restWrite:
        'Do not call rest.issues.{{name}} outside the task adapters. A task write belongs behind the adapter boundary.',
    },
  },
  create(context) {
    const path = repositoryPath(context.cwd, context.filename)
    if (!path.startsWith(taskLayerRoot) || isBoundaryModule(path)) return {}

    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== 'MemberExpression' || callee.computed) return
        if (callee.property.type !== 'Identifier') return
        const name = callee.property.name

        if (issueRestWrites.has(name)
          && callee.object.type === 'MemberExpression'
          && !callee.object.computed
          && callee.object.property.type === 'Identifier'
          && callee.object.property.name === 'issues') {
          context.report({ node, messageId: 'restWrite', data: { name } })
        }
      },
    }
  },
})
