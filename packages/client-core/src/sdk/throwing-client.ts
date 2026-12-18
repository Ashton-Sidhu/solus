import { ApiRequestError, callsOf, failureError, type AnswerOf, type ApiCall, type CallOptions, type ClientConfig } from './api-client'

export type RequestResultWithHeaders<Responses, _Headers, _ThrowOnError extends boolean> = AnswerOf<Responses>
export type Options<Data extends { headers?: object }, _ThrowOnError extends boolean> = CallOptions<Data, ClientInstance>
export type ClientInstance = <Responses, ThrowOnError extends boolean, Headers>(call: ApiCall) => Promise<RequestResultWithHeaders<Responses, Headers, ThrowOnError>>

export function createClient(config: ClientConfig): ClientInstance {
  const { send } = callsOf(config)
  return async <Responses, ThrowOnError extends boolean, Headers>(call: ApiCall): Promise<RequestResultWithHeaders<Responses, Headers, ThrowOnError>> => {
    const result = await send<AnswerOf<Responses>>(call)
    if (result.kind === 'not-modified') throw new ApiRequestError(304, 'not_modified', 'Nothing changed.')
    if (result.kind !== 'ok') throw failureError(result)
    if (call.entityTag) call.entityTag.value = result.etag ?? undefined
    return result.value
  }
}

export type { ClientConfig }
