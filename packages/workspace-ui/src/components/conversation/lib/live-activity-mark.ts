import { agentActivityOfTool } from '@solus/contracts/agent-activity'
import { DOT_MARK_FOR_ACTIVITY, type DotMarkName } from '@solus/client-core/dot-marks'

const STARTING_ACTIVITIES = new Set(['starting session', 'connecting', 'resuming'])

export function liveActivityMark(facts: {
  runningToolName: string | null
  activityLabel: string | undefined
  isStarting: boolean
  backgroundWait: { agentCardKey?: string } | null
}): DotMarkName {
  if (facts.runningToolName !== null) {
    return DOT_MARK_FOR_ACTIVITY[agentActivityOfTool(facts.runningToolName) ?? 'other']
  }
  if (facts.isStarting) return 'starting'
  if (facts.backgroundWait) return facts.backgroundWait.agentCardKey ? 'delegating' : 'background'
  const activity = facts.activityLabel?.replace(/\.{3}$|…$/u, '').trim().toLowerCase() ?? ''
  if (STARTING_ACTIVITIES.has(activity)) return 'starting'
  if (activity === 'writing') return 'writing'
  return 'thinking'
}
