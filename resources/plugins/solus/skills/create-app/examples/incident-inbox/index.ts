import { Effect, Layer } from 'effect'
import { z } from 'zod'
import { App, Host, operations, signal, webhookRequest } from '@solus/app/effect'

const { query, mutation } = operations(Layer.empty)
const Incident = z.object({ id: z.string().min(1), summary: z.string().min(1).max(500) })
const ById = Incident.pick({ id: true })

export const app = App.layer({
  name: 'Incident inbox',
  config: { analyst: { type: 'model', label: 'Incident analyst' } },
  signals: {
    'incident.received': signal({
      description: 'A new incident arrived.', payload: Incident,
      notification: {
        thread: '{{payload.id}}', title: 'Incident {{payload.id}}', text: '{{payload.summary}}', needsYou: true,
        actions: [{ label: 'Acknowledge', operation: 'acknowledge', input: { id: '{{payload.id}}' }, resolves: true }],
      },
    }),
    'incident.acknowledged': signal({
      description: 'An incident was acknowledged.', payload: ById,
      notification: { thread: '{{payload.id}}', title: 'Incident {{payload.id}}', text: 'Acknowledged', resolves: true },
    }),
  },
  webhooks: {
    incoming: {
      verify: {
        scheme: 'hmac', algorithm: 'sha256', signedText: '{{body}}',
        signature: { source: { kind: 'header', name: 'x-signature' }, format: { encoding: 'hex' } },
      },
      replayKey: '{{headers.x-delivery-id}}', run: 'receive',
    },
  },
  operations: {
    receive: mutation({
      description: 'Accept a signed incident delivery.', input: webhookRequest, output: z.boolean(),
    }, (request) => Effect.gen(function* () {
      const host = yield* Host
      if (host.caller.kind !== 'webhook') return yield* Effect.fail(new Error('Use the signed incident webhook.'))
      const incident = yield* Effect.try(() => Incident.parse(request.body))
      const inserted = host.sql.exec('INSERT INTO incidents (id, summary) VALUES (?, ?) ON CONFLICT(id) DO NOTHING',
        incident.id, incident.summary).rowsWritten > 0
      if (inserted) host.signals.emit('incident.received', incident)
      return inserted
    })),
    read: query({
      description: 'Read one received incident.', input: ById, output: Incident.nullable(),
    }, ({ id }) => Effect.gen(function* () {
      const host = yield* Host
      return host.sql.exec<z.infer<typeof Incident>>('SELECT id, summary FROM incidents WHERE id = ?', id).one()
    })),
    queue: query({
      description: 'Read up to 50 unacknowledged incidents, oldest first.', input: z.object({}), output: z.array(Incident),
    }, () => Effect.gen(function* () {
      const host = yield* Host
      return host.sql.exec<z.infer<typeof Incident>>(
        'SELECT id, summary FROM incidents WHERE acknowledged = 0 ORDER BY rowid LIMIT 50',
      ).all()
    })),
    acknowledge: mutation({
      description: 'Acknowledge one incident. Returns true if this call changed its state.', input: ById, output: z.boolean(),
    }, ({ id }) => Effect.gen(function* () {
      const host = yield* Host
      const changed = host.sql.exec('UPDATE incidents SET acknowledged = 1 WHERE id = ? AND acknowledged = 0', id).rowsWritten > 0
      if (changed) host.signals.emit('incident.acknowledged', { id })
      return changed
    })),
    analyze: mutation({
      description: 'Ask the configured model to analyze an uploaded text report.', requiresApproval: true,
      input: z.object({ fileId: z.string() }), output: z.object({ id: z.string() }),
    }, ({ fileId }) => Effect.gen(function* () {
      const host = yield* Host
      const file = yield* Effect.tryPromise(() => host.files.get(fileId))
      if (!file || file.size > 32000) return yield* Effect.fail(new Error('Choose a text report of at most 32 KB.'))
      const report = yield* Effect.tryPromise(() => host.files.text(fileId))
      return yield* Effect.tryPromise(() => host.models.start('analyst', {
        prompt: 'Summarize the observed incident and list the open questions.', input: { report },
        output: z.object({ summary: z.string(), questions: z.array(z.string()) }),
      }))
    })),
  },
})
