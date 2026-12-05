import type { SessionMeta } from '@solus/contracts/types'
import { hostReadinessCopy, isWaitingForHost, type HostReadinessState } from '@solus/client-core/host-readiness'
import { conversationProjectLabel, conversationTitle } from '../../unified-picker/lib/picker-rows'
import { relativeTime } from '../../../../lib/relative-time'
import { agentLabel } from '../../../../lib/agentAvailability'
import { providerMark, type ProviderMarkId } from '../../../insights/lib/provider'

export interface SessionRecordHeader {
  title: string
  agent: string
  agentMark: ProviderMarkId
  project: string
  activeAgo: string | null
}

export function sessionRecordHeader(meta: SessionMeta): SessionRecordHeader {
  const at = new Date(meta.lastTimestamp).getTime()
  return {
    title: conversationTitle(meta),
    agent: agentLabel(meta.provider),
    agentMark: providerMark(meta.provider),
    project: conversationProjectLabel(meta),
    activeAgo: Number.isFinite(at) && at > 0 ? relativeTime(at) : null,
  }
}

export interface RecordRunner {
  waits: boolean
  note: string
}

export function recordRunner(runner: { label: string; state: HostReadinessState } | null): RecordRunner {
  if (!runner) return { waits: false, note: 'Read only: the machine that ran this session is not on this device.' }
  const { readiness } = runner.state
  if (readiness === 'ready' || isWaitingForHost(readiness)) {
    return { waits: true, note: `Opening this session on ${runner.label}…` }
  }
  return { waits: false, note: `Read only: ${hostReadinessCopy(runner.state, runner.label).headline}.` }
}
