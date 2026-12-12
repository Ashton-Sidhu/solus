import type {
  PrMergeMethod,
  PrStack,
  PrStackHead,
  PrStackLayer,
  PrStackMergeResult,
  PullRequest,
} from '@solus/contracts/providers'
import type { PrStatusKey } from '../../prs/lib/prs-list-view'
import { defaultMergeMethod } from './merge-method'
import { prActionAllowed } from './merge-readiness'

export function stackPosition(stack: PrStack, number: number): number {
  return stack.layers.findIndex((layer) => layer.number === number) + 1
}

export function stackLayerStatus(layer: PrStackLayer): PrStatusKey {
  if (layer.state !== 'open') return layer.state
  return layer.draft ? 'draft' : 'open'
}

export interface StackMergePlan {
  stackNumber: number
  method: PrMergeMethod
  layers: PrStackLayer[]
  expectedHeads: PrStackHead[] | null
}

export function stackMergePlan(detail: PullRequest, stack: PrStack | null): StackMergePlan | null {
  if (detail.mergeQueue?.entry || detail.stack === null || !stack || detail.state !== 'open' || !prActionAllowed(detail, 'merge-stack')) return null
  const position = stackPosition(stack, detail.number)
  if (position === 0) return null
  const layers = stack.layers.slice(0, position).filter((layer) => layer.state === 'open')
  return {
    stackNumber: stack.number,
    method: defaultMergeMethod(detail.capabilities),
    layers,
    expectedHeads: stackExpectedHeads(layers),
  }
}

export function stackExpectedHeads(layers: readonly PrStackLayer[]): PrStackHead[] | null {
  const heads: PrStackHead[] = []
  for (const layer of layers) {
    if (!layer.headSha) return null
    heads.push({ number: layer.number, headSha: layer.headSha })
  }
  return heads
}

export function stackMergeOutcome(result: PrStackMergeResult): string {
  const count = result.pullRequests.length
  const noun = count === 1 ? 'pull request' : 'pull requests'
  if (result.status === 'auto-merge-enabled') return 'Stack auto-merge is on'
  return result.status === 'queued'
    ? `${count} ${noun} added to the merge queue`
    : `${count} ${noun} merged`
}
