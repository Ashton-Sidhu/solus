import { relative, sep } from 'node:path'

import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'





const taskLayerRoot = 'packages/server/src/data/tasks/'

const boundaryModules = [
  'packages/server/src/data/tasks/providers/',
  'packages/server/src/data/tasks/sources/',
]

const ticketWrites = new Set([
  'publishAssets',
])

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


const adapterFactories = new Set(['provider', 'source'])

const adapterTypeNames = new Set(['TaskProviderAdapter', 'TaskSourceAdapter'])


const adapterProperties = new Set(['adapter'])

function repositoryPath(cwd: string, filename: string): string {
  return relative(cwd, filename).split(sep).join('/')
}

function isBoundaryModule(path: string): boolean {
  return boundaryModules.some((module) => path.startsWith(module))
}

function calleeName(node: ESTree.Expression): string | null {
  if (node.type === 'Identifier') return node.name
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') {
    return node.property.name
  }
  return null
}

function unwrap(node: ESTree.Expression): ESTree.Expression {
  if (node.type === 'AwaitExpression') return unwrap(node.argument)
  if (node.type === 'TSNonNullExpression' || node.type === 'TSAsExpression') return unwrap(node.expression)
  return node
}

function namesAdapterType(node: ESTree.Node | null | undefined): boolean {
  if (!node) return false
  switch (node.type) {
    case 'TSTypeAnnotation':
      return namesAdapterType(node.typeAnnotation)
    case 'TSTypeReference':
      if (node.typeName.type === 'Identifier' && adapterTypeNames.has(node.typeName.name)) return true
      return (node.typeArguments?.params ?? []).some(namesAdapterType)
    case 'TSUnionType':
    case 'TSIntersectionType':
      return node.types.some(namesAdapterType)
    case 'TSArrayType':
      return namesAdapterType(node.elementType)
    default:
      return false
  }
}

export const noGithubTaskEscapesRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Write to a GitHub or Jira task through a task adapter, so each write takes one path.',
    },
    messages: {
      providerWrite:
        'Do not call {{name}} on a raw client. Bind a task adapter from taskAdapters().provider(...) and call it there, so asset publishing and comment normalization happen on every path.',
      restWrite:
        'Do not call rest.issues.{{name}} outside the task adapters. A task write belongs behind the adapter boundary.',
    },
  },
  create(context) {
    const path = repositoryPath(context.cwd, context.filename)
    if (!path.startsWith(taskLayerRoot) || isBoundaryModule(path)) return {}

    const adapterBindings = new Set<string>()

    const declareIfAdapter = (name: ESTree.Node, annotated: boolean, init?: ESTree.Expression | null) => {
      if (name.type !== 'Identifier') return
      if (annotated) {
        adapterBindings.add(name.name)
        return
      }
      if (!init) return
      const value = unwrap(init)
      if (value.type !== 'CallExpression') return
      const factory = calleeName(value.callee as ESTree.Expression)
      if (factory && adapterFactories.has(factory)) adapterBindings.add(name.name)
    }

    return {
      VariableDeclarator(node) {
        declareIfAdapter(node.id, namesAdapterType(node.id.typeAnnotation), node.init)
      },
      Identifier(node) {
        if (namesAdapterType(node.typeAnnotation)) adapterBindings.add(node.name)
      },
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
          return
        }

        if (!ticketWrites.has(name)) return
        const receiver = callee.object
        if (receiver.type === 'ThisExpression') return
        if (receiver.type === 'Identifier' && adapterBindings.has(receiver.name)) return
        if (receiver.type === 'MemberExpression'
          && !receiver.computed
          && receiver.property.type === 'Identifier'
          && adapterProperties.has(receiver.property.name)) {
          return
        }
        context.report({ node, messageId: 'providerWrite', data: { name } })
      },
    }
  },
})
