import { callsOf, invalidResponse, type AnswerOf, type ApiCall, type ApiResult, type CallOptions, type ClientConfig, type EventDataOf } from './api-client'
import type { ApiEvent, ApiEvents } from './event-stream'

export type RequestResultWithHeaders<Responses, _Headers, _ThrowOnError extends boolean> = ApiResult<AnswerOf<Responses>>
export type StreamResultWithHeaders<Responses, _Headers, _ThrowOnError extends boolean, _Event = never> = ApiResult<ApiEvents<EventDataOf<AnswerOf<Pick<Responses, keyof Responses & '200'>>>> | null>
export type SuccessOf<Responses> = AnswerOf<Responses>
export type ServerSentEvent<Data> = ApiEvent<EventDataOf<Data>>
export type TypedEvent<Data> = ServerSentEvent<Data>
export type Options<Data extends { headers?: object }, _ThrowOnError extends boolean> = CallOptions<Data, ClientInstance>
export interface ClientInstance {
  <Responses, ThrowOnError extends boolean, Headers>(call: ApiCall): Promise<RequestResultWithHeaders<Responses, Headers, ThrowOnError>>
  stream<Responses, ThrowOnError extends boolean, _Event, Headers>(call: ApiCall): Promise<StreamResultWithHeaders<Responses, Headers, ThrowOnError>>
}

export function createClient(config: ClientConfig): ClientInstance {
  const { send, open } = callsOf(config)
  const request = async <Responses>(call: ApiCall) => {
    const result = await send<AnswerOf<Responses>>(call)
    return result.kind === 'not-modified' ? invalidResponse(call, 'nothing changed') : result
  }
  return Object.assign(request, { stream: open })
}

export type { ClientConfig }
