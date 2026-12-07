import { Effect, Layer } from 'effect'
import { z } from 'zod'
import { App, Host, operations } from '@solus/app/effect'

const { query } = operations(Layer.empty)

export const app = App.layer({
  name: 'App',
  description: 'A new Solus app.',
  config: {
    title: { type: 'text', label: 'Title', default: 'App' },
  },
  operations: {
    status: query(
      { description: 'Read the configured app title.', input: z.object({}), output: z.string() },
      () => Effect.gen(function* () {
        const { config } = yield* Host
        return String(config.title)
      }),
    ),
  },
})
