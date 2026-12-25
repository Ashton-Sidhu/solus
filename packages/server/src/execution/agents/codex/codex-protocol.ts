import type {
  ClientRequest,
  InitializeResponse,
  RequestId,
  ServerNotification,
  ServerRequest,
} from './generated'
import type {
  ConfigReadResponse,
  ConfigRequirementsReadResponse,
  GetAccountResponse,
  LoginAccountResponse,
  CancelLoginAccountResponse,
  GetAccountRateLimitsResponse,
  ModelListResponse,
  SkillsExtraRootsSetResponse,
  SkillsListResponse,
  ThreadCompactStartResponse,
  ThreadForkParams,
  ThreadForkResponse,
  ThreadGoalClearResponse,
  ThreadGoalGetResponse,
  ThreadGoalSetParams,
  ThreadGoalSetResponse,
  ThreadListResponse,
  ThreadReadResponse,
  ThreadResumeParams,
  ThreadResumeResponse,
  ThreadStartParams,
  ThreadStartResponse,
  ThreadUnarchiveResponse,
  ThreadUnsubscribeResponse,
  TurnInterruptResponse,
  TurnSteerParams,
  TurnSteerResponse,
  TurnStartParams,
  TurnStartResponse,
} from './generated/v2'

export type JsonRpcId = RequestId
export type CodexServerNotification = ServerNotification
export type CodexServerRequest = ServerRequest
export type CodexClientMethod = ClientRequest['method']

export type CodexClientParams<M extends CodexClientMethod> =
  Extract<ClientRequest, { method: M }>['params']

export interface JsonRpcResponse {
  jsonrpc?: '2.0'
  id: JsonRpcId
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export type JsonRpcRequest = CodexServerRequest & { jsonrpc?: '2.0' }
export type JsonRpcNotification = CodexServerNotification & { jsonrpc?: '2.0' }
export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse

export type CodexThreadStartResponse = ThreadStartResponse
export type CodexThreadResumeResponse = ThreadResumeResponse
export type CodexThreadForkResponse = ThreadForkResponse
export type CodexTurnStartResponse = TurnStartResponse
export type CodexTurnSteerResponse = TurnSteerResponse
export type CodexThreadListResponse = ThreadListResponse
export type CodexThreadReadResponse = ThreadReadResponse
export type CodexModelListResponse = ModelListResponse
export type CodexSkillsListResponse = SkillsListResponse
export type CodexThreadGoalResponse = ThreadGoalGetResponse | ThreadGoalSetResponse
export type CodexThreadGoalClearResponse = ThreadGoalClearResponse

export type CodexThreadConfigExtras = {
  experimentalRawEvents?: boolean
  persistExtendedHistory?: boolean
  reasoning_effort?: string
}

export type CodexTurnConfigExtras = {
  reasoning_effort?: string
  collaborationMode?: {
    mode: 'default' | 'plan'
    settings: {
      model: string
      reasoning_effort: string
    }
  }
}

export type CodexThreadStartParams = ThreadStartParams & CodexThreadConfigExtras
export type CodexThreadResumeParams = ThreadResumeParams & CodexThreadConfigExtras & { excludeTurns?: boolean }
export type CodexThreadForkParams = ThreadForkParams
export type CodexTurnStartParams = TurnStartParams & CodexTurnConfigExtras
export type CodexTurnSteerParams = TurnSteerParams
export type CodexThreadGoalSetParams = ThreadGoalSetParams

export interface CodexResponseByMethod {
  initialize: InitializeResponse
  'config/read': ConfigReadResponse
  'configRequirements/read': ConfigRequirementsReadResponse
  'skills/extraRoots/set': SkillsExtraRootsSetResponse
  'thread/compact/start': ThreadCompactStartResponse
  'thread/start': CodexThreadStartResponse
  'thread/resume': CodexThreadResumeResponse
  'thread/fork': CodexThreadForkResponse
  'thread/list': CodexThreadListResponse
  'thread/read': CodexThreadReadResponse
  'thread/unarchive': ThreadUnarchiveResponse
  'thread/unsubscribe': ThreadUnsubscribeResponse
  'thread/goal/get': ThreadGoalGetResponse
  'thread/goal/set': ThreadGoalSetResponse
  'thread/goal/clear': ThreadGoalClearResponse
  'turn/start': CodexTurnStartResponse
  'turn/steer': CodexTurnSteerResponse
  'turn/interrupt': TurnInterruptResponse
  'skills/list': CodexSkillsListResponse
  'model/list': CodexModelListResponse
  'account/login/start': LoginAccountResponse
  'account/login/cancel': CancelLoginAccountResponse
  'account/read': GetAccountResponse
  'account/rateLimits/read': GetAccountRateLimitsResponse
}

export type CodexTypedMethod = keyof CodexResponseByMethod
export type CodexResponseFor<M extends CodexTypedMethod> = CodexResponseByMethod[M]
