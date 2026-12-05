import type { Edge, Node } from '@xyflow/svelte'
import type { AppCaller, AppStepState } from '@solus/contracts/apps'
import { flowEdge } from './flow'
import type { GraphStep, RunGraph } from './run-graph'


export const RUN_NODE_WIDTH = 210
export const RUN_NODE_HEIGHT = 52
const ROW_GAP = 40
const COLUMN_GAP = 30

export type RunTriggerNodeData = {
  kind: 'trigger'
  caller: AppCaller
  name: string
  detail: string
}

export type RunStepNodeData = {
  kind: 'step'
  entry: GraphStep
  state: AppStepState | 'not-run'
}

export type RunFlowNode = Node<RunTriggerNodeData, 'trigger'> | Node<RunStepNodeData, 'step'>

export interface RunFlow {
  nodes: RunFlowNode[]
  edges: Edge[]
}

export const RUN_TRIGGER_NODE_ID = 'trigger'

export function runStepNodeId(name: string): string {
  return `step:${name}`
}

export function runFlow(graph: RunGraph, trigger: Omit<RunTriggerNodeData, 'kind'>): RunFlow {
  const origin: [number, number] = [0.5, 0]
  const fixed = { width: RUN_NODE_WIDTH, height: RUN_NODE_HEIGHT, origin, draggable: false, connectable: false, selectable: false, focusable: false }
  const rowY = (row: number) => row * (RUN_NODE_HEIGHT + ROW_GAP)
  const columnX = (index: number, count: number) => (index - (count - 1) / 2) * (RUN_NODE_WIDTH + COLUMN_GAP)

  const nodes: RunFlowNode[] = [{ id: RUN_TRIGGER_NODE_ID, type: 'trigger', position: { x: 0, y: 0 }, data: { kind: 'trigger', ...trigger }, ...fixed }]
  const edges: Edge[] = []
  let above = [RUN_TRIGGER_NODE_ID]
  graph.layers.forEach((layer, index) => {
    const row: string[] = []
    layer.forEach((entry, column) => {
      const id = runStepNodeId(entry.name)
      const state = entry.step?.state ?? 'not-run'
      nodes.push({ id, type: 'step', position: { x: columnX(column, layer.length), y: rowY(index + 1) }, data: { kind: 'step', entry, state }, ...fixed })
      for (const source of above) edges.push(flowEdge(source, id, state === 'not-run'))
      row.push(id)
    })
    above = row
  })
  return { nodes, edges }
}
