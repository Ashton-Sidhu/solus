import { Context, Effect, Layer } from 'effect'
import { z } from 'zod'
import { App, Host, integration, operations } from '@solus/app/effect'

const Repository = z.object({ full_name: z.string(), private: z.boolean() })
type Repository = z.infer<typeof Repository>

export class Directory extends Context.Service<Directory, {
  readonly list: (page: number) => Effect.Effect<Repository[], Error, Host>
}>()('browser/Directory') {}

export const github = Layer.succeed(Directory, {
  list: (page) => integration('github', 'request', {
    path: '/user/repos', query: { per_page: 30, page, sort: 'updated' },
  }, z.array(Repository)),
})

export const list = Effect.fn('repositories.list')(function* (page: number) {
  const directory = yield* Directory
  return yield* directory.list(page)
})

const { query } = operations(github)
export const app = App.layer({
  name: 'Repository browser',
  integrations: ['github'],
  operations: {
    list: query({
      description: 'List a page of repositories available to the current GitHub account.',
      input: z.object({ page: z.number().int().min(1) }), output: z.array(Repository),
    }, ({ page }) => list(page)),
  },
})
