import { Clock, Effect, Layer } from 'effect'
import { z } from 'zod'
import { App, Host, Workflow, integration, operations, signal, workflow } from '@solus/app/effect'

const Day = z.object({ day: z.iso.date() })
const Digest = Day.extend({ count: z.number().int().nonnegative() })
const { query, mutation } = operations(Layer.empty)

export const app = App.layer({
  name: 'Daily issue digest',
  ui: false,
  appIntegrations: ['github'],
  config: { repository: { type: 'text', label: 'Repository (owner/name)', default: '' } },
  schedules: { morning: { cron: '0 9 * * *', timezone: 'UTC', run: 'start' } },
  signals: {
    'digest.ready': signal({
      description: 'A daily count was recorded.', payload: Digest,
      notification: { thread: '{{payload.day}}', title: 'Digest of {{payload.day}}', text: 'Count: {{payload.count}}' },
    }),
  },
  operations: {
    start: mutation({
      description: 'Start the digest for the current UTC day.', input: z.object({}), output: z.string(),
    }, () => Effect.gen(function* () {
      const host = yield* Host
      const day = new Date(yield* Clock.currentTimeMillis).toISOString().slice(0, 10)
      const run = yield* Effect.tryPromise(() => host.workflows.start('collect', { day }, { key: day }))
      return run.id
    })),
    count: query({
      description: 'Read the current open issue count.', input: z.object({}), output: z.number().int(),
    }, () => Effect.gen(function* () {
      const host = yield* Host
      const repository = String(host.config.repository).trim()
      if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) return yield* Effect.fail(new Error('Set Repository to owner/name in Manage.'))
      const result = yield* integration('github', 'request', {
        path: '/search/issues', query: { q: `repo:${repository} is:issue is:open`, per_page: 1 },
      }, z.object({ total_count: z.number().int(), incomplete_results: z.boolean() }))
      if (result.incomplete_results) return yield* Effect.fail(new Error('GitHub returned an incomplete count.'))
      return result.total_count
    })),
    save: mutation({
      description: 'Store a count collected by the digest workflow.', input: Digest, output: z.boolean(),
    }, (digest) => Effect.gen(function* () {
      const host = yield* Host
      if (host.caller.kind !== 'workflow' || host.caller.workflow !== 'collect') {
        return yield* Effect.fail(new Error('Start the digest to collect a count.'))
      }
      const inserted = host.sql.exec('INSERT INTO digests(day, count) VALUES (?, ?) ON CONFLICT(day) DO NOTHING',
        digest.day, digest.count).rowsWritten > 0
      if (inserted) host.signals.emit('digest.ready', digest)
      return inserted
    })),
    read: query({
      description: 'Read the saved count for one UTC day.', input: Day, output: Digest.nullable(),
    }, ({ day }) => Effect.gen(function* () {
      const host = yield* Host
      return host.sql.exec<z.infer<typeof Digest>>('SELECT day, count FROM digests WHERE day = ?', day).one()
    })),
  },
  workflows: {
    collect: workflow({ description: 'Read a count and record it once.', input: Day }, ({ day }) =>
      Effect.gen(function* () {
        const { step } = yield* Workflow
        const count = yield* Effect.tryPromise(() => step.runQuery<number>('count', 'count', {}))
        return yield* Effect.tryPromise(() => step.runMutation('save', 'save', { day, count }))
      })),
  },
})
