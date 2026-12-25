import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { parseUserKey } from '@solus/contracts/user'
import { MACHINE_USE_PEOPLE_MAX, type MachineSessionUse } from '@solus/contracts/uplink'
import { apiTime } from '@solus/contracts/solus-api/records'
import { getDatabase } from '../../db/database'
import { serviceSession } from '../../db/host-tables'
import { personTurnsInServiceSessions } from '../service-runs/service-run-store'
import { personalResourceState } from '../personal-state/schema'
import { session } from './schema'

const useRowSchema = z.object({ created_by: z.string(), last_activity_at: z.coerce.number() })

export async function sessionUseByPerson(): Promise<MachineSessionUse[]> {
  const rows = useRowSchema.array().parse(await getDatabase().all(sql`
    SELECT s.created_by, MAX(s.last_activity_at) AS last_activity_at
    FROM ${session} s
    LEFT JOIN ${personalResourceState} v ON v.resource_kind = 'session' AND v.resource_id = s.session_id
      AND v.organization_id = s.organization_id AND v.created_by = s.created_by
    LEFT JOIN ${serviceSession} ss ON ss.session_id = s.session_id
    WHERE s.runner_host_id IS NULL AND s.started_at IS NOT NULL AND v.archived_at IS NULL
      AND ss.session_id IS NULL
    GROUP BY s.created_by
  `))
  const latest = new Map<string, number>()
  for (const { personKey, at } of [...rows.map((row) => ({ personKey: row.created_by, at: row.last_activity_at })), ...personTurnsInServiceSessions()]) {
    latest.set(personKey, Math.max(at, latest.get(personKey) ?? 0))
  }
  return [...latest].sort(([, a], [, b]) => b - a).slice(0, MACHINE_USE_PEOPLE_MAX).map(([personKey, at]) => {
    const id = parseUserKey(personKey)
    return { userId: id.kind === 'account' ? id.accountId : null, lastActivityAt: apiTime(at) }
  })
}
