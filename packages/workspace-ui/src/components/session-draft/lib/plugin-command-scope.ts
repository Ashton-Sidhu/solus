import type {
  AgentId,
  GitCheckout,
  IpcContext,
  RunConfig,
} from '@solus/contracts/types'
import { checkoutGit, checkoutPlace, projectIdOf, runHost } from '../../../contexts/workspace/run-location'

export interface DraftPluginCommandScope {
  workingDirectory: string
  provider: AgentId
  modelId: string | null
  context: IpcContext
}

export function draftPluginCommandIdentity(run: RunConfig, fallbackProvider: AgentId): string {
  const place = checkoutPlace(run)
  return `${place?.serverId ?? runHost(run)}\0${place?.path ?? ''}\0${run.provider ?? fallbackProvider}\0${run.modelConfig.modelId ?? ''}\0${projectIdOf(run) ?? ''}`
}

export function draftPluginCommandScope(
  run: RunConfig,
  fallbackProvider: AgentId,
  draftId: string,
  contextForEnvironment: (
    workingDirectory: string,
    gitContext: GitCheckout | null,
    sourceId: string,
  ) => IpcContext,
): DraftPluginCommandScope {
  const provider = run.provider ?? fallbackProvider
  const workingDirectory = checkoutPlace(run)?.path ?? '~'
  const context = contextForEnvironment(
    workingDirectory,
    checkoutGit(run),
    draftId,
  )
  context.session.provider = provider
  context.session.preferredModel = run.modelConfig.modelId
  return {
    workingDirectory,
    provider,
    modelId: run.modelConfig.modelId,
    context,
  }
}
