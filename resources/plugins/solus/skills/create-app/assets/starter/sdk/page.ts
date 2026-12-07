import { useEffect, useState } from 'react'
import { Effect, type Layer } from 'effect'
import { appClient, type NameOf, type InputOf, type TypedMutateOptions } from '@solus/app'

function callFailure(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function routeParts(): string[] {
  return location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
}

export function useRoute(): string[] {
  const [parts, setParts] = useState(routeParts)
  useEffect(() => {
    const update = () => setParts(routeParts())
    addEventListener('hashchange', update)
    return () => removeEventListener('hashchange', update)
  }, [])
  return parts
}

export function pageClient<App extends Layer.Any>() {
  type Definition = Layer.Success<App>
  const client = appClient<Definition>()
  return {
    useConfig: client.useConfig,
    useQuery: client.useQuery,
    query<Name extends NameOf<Definition, 'query'>>(name: Name, input: InputOf<Definition, Name>) {
      return Effect.tryPromise({ try: () => client.query(name, input), catch: callFailure })
    },
    mutate<Name extends NameOf<Definition, 'mutation'>>(
      name: Name, input: InputOf<Definition, Name>, options?: TypedMutateOptions<Definition>,
    ) {
      return Effect.tryPromise({ try: () => client.mutate(name, input, options), catch: callFailure })
    },
  }
}
