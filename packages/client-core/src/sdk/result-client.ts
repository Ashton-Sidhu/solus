import { callsOf, invalidResponse, type AnswerOf, type ApiCall, type ApiResult, type CallOptions, type ClientConfig } from './api-client'

export type RequestResultWithHeaders<Responses, _Headers, _ThrowOnError extends boolean> = ApiResult<AnswerOf<Responses>>
export type Options<Data extends { headers?: object }, _ThrowOnError extends boolean> = CallOptions<Data, ClientInstance>
export type ClientInstance = <Responses, ThrowOnError extends boolean, Headers>(call: ApiCall) => Promise<RequestResultWithHeaders<Responses, Headers, ThrowOnError>>

export function createClient(config: ClientConfig): ClientInstance {
  const send = callsOf(config)
  return async <Responses>(call: ApiCall) => {
    const result = await send<AnswerOf<Responses>>(call)
    return result.kind === 'not-modified' ? invalidResponse(call, 'nothing changed') : result
  }
}

export type { ClientConfig }
