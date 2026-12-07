import { Context, Effect, Layer } from 'effect'
import { z } from 'zod'
import {
  mutation as hostMutation, query as hostQuery, workflow as hostWorkflow,
  defineApp, type AppInput, type ConfigField, type OperationMap, type Context as OperationContext, type WorkflowContext,
} from '@solus/app/backend'

export { defineApp, signal, webhookRequest, NonRetryableError } from '@solus/app/backend'

export class Host extends Context.Service<Host, OperationContext>()('solus/app/Host') {}
export class Workflow extends Context.Service<Workflow, WorkflowContext>()('solus/app/Workflow') {}

const applicationKey = 'solus/app/Application'

export const App = {
  layer<Operations extends OperationMap, Config extends { [name: string]: ConfigField }>(
    declaration: AppInput<Operations, Config>,
  ) {
    const definition = defineApp(declaration)
    return Layer.succeed(Context.Service<typeof definition>(applicationKey), definition)
  },
}

export function resolveApp<Definition>(app: Layer.Layer<Definition>) {
  return Effect.runSync(Effect.scoped(Effect.gen(function* () {
    const services = yield* Layer.build(app)
    return Context.get(services, Context.Service<Definition>(applicationKey))
  })))
}

type Options<Input extends z.ZodType, Output extends z.ZodType> = {
  description: string
  input: Input
  output: Output
  timeoutSeconds?: number
  requiresApproval?: boolean
}

export function operations<Services, LayerError>(layer: Layer.Layer<Services, LayerError, Host>) {
  function run<A, E>(context: OperationContext, program: Effect.Effect<A, E, Services | Host>) {
    return Effect.runPromise(program.pipe(Effect.provide(layer), Effect.provideService(Host, context)))
  }

  return {
    query<Input extends z.ZodType, Output extends z.ZodType, E>(
      options: Options<Input, Output>,
      handle: (input: z.output<Input>) => Effect.Effect<z.input<Output>, E, Services | Host>,
    ) {
      return hostQuery(options, (context, input) => run(context, handle(input)))
    },
    mutation<Input extends z.ZodType, Output extends z.ZodType, E>(
      options: Options<Input, Output>,
      handle: (input: z.output<Input>) => Effect.Effect<z.input<Output>, E, Services | Host>,
    ) {
      return hostMutation(options, (context, input) => run(context, handle(input)))
    },
  }
}

export function workflow<Input extends z.ZodType, A, E>(
  options: { description: string; input: Input },
  handle: (input: z.output<Input>) => Effect.Effect<A, E, Workflow>,
) {
  return hostWorkflow(options, (context, input) =>
    Effect.runPromise(handle(input).pipe(Effect.provideService(Workflow, context))))
}

export function integration<Output extends z.ZodType>(slug: string, tool: string, input: object, output: Output) {
  return Effect.gen(function* () {
    const host = yield* Host
    return yield* Effect.tryPromise({
      try: async () => {
        const call = host.tools[slug]?.[tool]
        if (!call) throw new Error(`Connect ${slug} and check that it provides ${tool}.`)
        return output.parse(await call(input))
      },
      catch: (error) => error instanceof Error ? error : new Error(`The ${slug} tool ${tool} failed.`),
    })
  })
}

export function requestJson<Output extends z.ZodType>(url: URL, init: RequestInit, output: Output) {
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(url, { ...init, signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal })
      if (!response.ok) throw new Error(`${url.hostname} returned HTTP ${response.status}.`)
      return output.parse(await response.json())
    },
    catch: (error) => error instanceof Error ? error : new Error('The API request failed.'),
  })
}

export function graphql<Output extends z.ZodType>(
  url: URL, document: string, variables: object, output: Output, headers?: HeadersInit,
) {
  const requestHeaders = new Headers(headers)
  requestHeaders.set('Content-Type', 'application/json')
  return Effect.gen(function* () {
    const result = yield* requestJson(url, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ query: document, variables }),
    }, z.object({ data: z.json().optional(), errors: z.array(z.object({ message: z.string() })).optional() }))
    if (result.errors?.length) return yield* Effect.fail(new Error(result.errors.map((error) => error.message).join('; ')))
    return yield* Effect.try(() => output.parse(result.data))
  })
}
