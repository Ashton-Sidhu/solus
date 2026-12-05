import { z } from 'zod'

export const connectionStageSchema = z.enum(['device', 'cloud', 'tunnel', 'host'])
export type ConnectionStage = z.infer<typeof connectionStageSchema>

export const connectionStageResultSchema = z.enum(['ok', 'failed', 'unknown'])
export type ConnectionStageResult = z.infer<typeof connectionStageResultSchema>

export const connectionStageReportSchema = z.object({
  stage: connectionStageSchema,
  label: z.string(),
  result: connectionStageResultSchema,
  detail: z.string().nullable(),
})
export type ConnectionStageReport = z.infer<typeof connectionStageReportSchema>

export const hostSelfTestCauseSchema = z.enum([
  'link-rejected',
  'cloud-unreachable',
  'cloudflared-missing',
  'connector-stopped',
  'connector-connecting',
  'edge-blocked',
  'no-connector',
  'origin-unreachable',
  'port-conflict',
  'listener-silent',
  'other-host-answered',
  'unexpected-answer',
  'dns-failed',
  'address-timeout',
  'address-unreachable',
])
export type HostSelfTestCause = z.infer<typeof hostSelfTestCauseSchema>

export const hostSelfTestProblemSchema = z.object({
  stage: connectionStageSchema,
  cause: hostSelfTestCauseSchema,
  reason: z.string(),
  fix: z.string(),
  hint: z.string().nullable(),
})
export type HostSelfTestProblem = z.infer<typeof hostSelfTestProblemSchema>

export const hostSelfTestSchema = z.object({
  checkedAt: z.number(),
  reachable: z.boolean().nullable(),
  summary: z.string(),
  stages: z.array(connectionStageReportSchema),
  problem: hostSelfTestProblemSchema.nullable(),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
})
export type HostSelfTest = z.infer<typeof hostSelfTestSchema>

const STAGE_RESULT_LABELS = { ok: 'OK', failed: 'Failed', unknown: 'Unknown' } satisfies { [result in ConnectionStageResult]: string }

export function connectionStageResultLabel(result: ConnectionStageResult): string {
  return STAGE_RESULT_LABELS[result]
}

export function connectionStageLine(report: ConnectionStageReport): string {
  return `${report.label}: ${STAGE_RESULT_LABELS[report.result]}${report.detail ? ` (${report.detail})` : ''}`
}
