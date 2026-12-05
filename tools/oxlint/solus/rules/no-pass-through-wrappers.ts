import { defineRule } from '@oxlint/plugins'

import type { ESTree } from '@oxlint/plugins'

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function

function isTopLevel(node: FunctionNode): boolean {
  let current: ESTree.Node = node
  while (current.parent.type !== 'Program') {
    const parent = current.parent
    if (parent.type === 'ExportNamedDeclaration' || parent.type === 'ExportDefaultDeclaration') {
      current = parent
      continue
    }
    if (parent.type === 'VariableDeclarator' || parent.type === 'VariableDeclaration') {
      current = parent
      continue
    }
    return false
  }
  return true
}

function isFreeClassMethod(node: FunctionNode): boolean {
  const parent = node.parent
  if (parent.type !== 'MethodDefinition' && parent.type !== 'PropertyDefinition') return false
  if (parent.value !== node || parent.parent.type !== 'ClassBody') return false

  const declaration = parent.parent.parent
  if (declaration.type !== 'ClassDeclaration' && declaration.type !== 'ClassExpression') return false
  return !declaration.superClass && !declaration.implements?.length
}

function returnedCall(node: FunctionNode): ESTree.CallExpression | null {
  if (node.body === null) return null
  if (node.body.type === 'CallExpression') return node.body
  if (node.body.type !== 'BlockStatement' || node.body.body.length !== 1) return null

  const statement = node.body.body[0]
  if (statement.type !== 'ReturnStatement' || statement.argument?.type !== 'CallExpression') {
    return null
  }
  return statement.argument
}

function isNamedWrapper(node: FunctionNode): boolean {
  if (node.type === 'FunctionDeclaration') return true

  const parent = node.parent
  return parent.type === 'VariableDeclarator' && parent.init === node
}

function forwardedParameterName(parameter: ESTree.ParamPattern): string | null {
  if (parameter.type === 'Identifier') return parameter.name
  if (parameter.type !== 'RestElement' || parameter.argument.type !== 'Identifier') return null
  return parameter.argument.name
}

function forwardsParametersUnchanged(node: FunctionNode, call: ESTree.CallExpression): boolean {
  if (call.callee.type !== 'Identifier') return false
  return forwardsParameters(node, call)
}

function forwardsParameters(node: FunctionNode, call: ESTree.CallExpression): boolean {
  if (node.params.length !== call.arguments.length) return false

  return node.params.every((parameter, index) => {
    const parameterName = forwardedParameterName(parameter)
    if (parameterName === null) return false

    const argument = call.arguments[index]
    if (parameter.type === 'RestElement') {
      return argument.type === 'SpreadElement' &&
        argument.argument.type === 'Identifier' &&
        argument.argument.name === parameterName
    }
    return argument.type === 'Identifier' && argument.name === parameterName
  })
}

function forwardsThroughOwnMethod(
  node: FunctionNode,
  call: ESTree.CallExpression,
  imported: ReadonlySet<string>,
): boolean {
  if (call.callee.type !== 'Identifier' || call.arguments.length !== 1) return false
  if (!imported.has(call.callee.name)) return false

  const [argument] = call.arguments
  if (argument.type !== 'CallExpression') return false
  if (argument.callee.type !== 'MemberExpression' || argument.callee.object.type !== 'ThisExpression') {
    return false
  }
  return forwardsParameters(node, argument)
}

export const noPassThroughWrappersRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow standalone named wrappers that only return another call with the same arguments.',
    },
    messages: {
      passThroughWrapper:
        'Inline this pass-through wrapper, or add validation, defaults, error handling, memoization, or a meaningfully narrower interface.',
      composedWrapper:
        'Inline this wrapper: it only hands one of its own methods to another function, and every caller can already call both.',
    },
  },
  create(context) {
    const imported = new Set<string>()
    const inspect = (node: FunctionNode) => {
      const call = returnedCall(node)
      if (call === null) return
      if (isTopLevel(node) && isNamedWrapper(node) && forwardsParametersUnchanged(node, call)) {
        context.report({ node, messageId: 'passThroughWrapper' })
        return
      }
      if (isFreeClassMethod(node) && forwardsThroughOwnMethod(node, call, imported)) {
        context.report({ node, messageId: 'composedWrapper' })
      }
    }

    return {
      ImportDeclaration(node) {
        for (const specifier of node.specifiers) imported.add(specifier.local.name)
      },
      ArrowFunctionExpression: inspect,
      FunctionDeclaration: inspect,
      FunctionExpression: inspect,
    }
  },
})
