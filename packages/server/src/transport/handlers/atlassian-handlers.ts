import { z } from 'zod'
import type {
  AtlassianApiTokenConnectResult,
  AtlassianJiraProject,
  AtlassianOAuthStartResult,
  AtlassianStatus,
} from '@solus/contracts/atlassian'
import type { SolusServer } from '../server'
import { atlassianRequest, connectedSite } from '../../atlassian/api'
import { clearCredential, loadCredential } from '../../atlassian/token-store'
import {
  AtlassianCallbackPortBusyError,
  AtlassianOAuthUnconfiguredError,
  cancelOAuthFlow,
  isOAuthConfigured,
  startOAuthFlow,
} from '../../atlassian/oauth'
import { AtlassianApiTokenError } from '@solus/contracts/atlassian-api-token'
import { connectWithApiToken } from '../../atlassian/api-token'
import { isApiMode } from '../../host/api-mode'
import { usesAccountIntegration } from '../../connection-credentials/connection-credentials'

export interface AtlassianHandlerDependencies {
  cancelOAuthFlow: typeof cancelOAuthFlow
  connectWithApiToken: typeof connectWithApiToken
  isOAuthConfigured: typeof isOAuthConfigured
  startOAuthFlow: typeof startOAuthFlow
}

const defaultDependencies: AtlassianHandlerDependencies = {
  cancelOAuthFlow,
  connectWithApiToken,
  isOAuthConfigured,
  startOAuthFlow,
}

export function registerAtlassianHandlers(
  server: SolusServer,
  dependencies: AtlassianHandlerDependencies = defaultDependencies,
): void {
  server.register('atlassianStatus', async (): Promise<AtlassianStatus> => {
    const credential = await loadCredential()
    const apiTokenAvailable = !usesAccountIntegration()
    if (!credential) return { connected: false, oauthAvailable: dependencies.isOAuthConfigured(), apiTokenAvailable }
    const status: AtlassianStatus = {
      connected: true,
      siteUrl: credential.siteUrl,
      cloudId: credential.cloudId,
      products: credential.products,
      oauthAvailable: dependencies.isOAuthConfigured(),
      apiTokenAvailable,
      authMethod: credential.kind ?? 'oauth',
    }
    if (credential.siteName) status.siteName = credential.siteName
    return status
  })

  server.register('atlassianStartOAuth', async (args): Promise<AtlassianOAuthStartResult> => {
    try {
      const [callbackBaseUrl] = args
      if (isApiMode()) {
        if (!callbackBaseUrl) return { ok: false, error: 'The workspace service needs the callback origin to start an Atlassian sign-in.' }
        return { ok: true, ...(await dependencies.startOAuthFlow({ callbackBaseUrl })) }
      }
      return { ok: true, ...(await dependencies.startOAuthFlow()) }
    } catch (error) {
      if (error instanceof AtlassianOAuthUnconfiguredError || error instanceof AtlassianCallbackPortBusyError) {
        return { ok: false, error: error.message }
      }
      throw error
    }
  })

  server.register('atlassianCancelOAuth', () => {
    dependencies.cancelOAuthFlow()
  })

  server.register('atlassianConnectApiToken', async (args): Promise<AtlassianApiTokenConnectResult> => {
    const [input] = args
    try {
      dependencies.cancelOAuthFlow()
      await dependencies.connectWithApiToken(input)
      return { ok: true }
    } catch (error) {
      if (error instanceof AtlassianApiTokenError) return { ok: false, error: error.message }
      throw error
    }
  })

  server.register('atlassianDisconnect', async () => {
    dependencies.cancelOAuthFlow()
    await clearCredential()
  })

  server.register('atlassianJiraProjects', async (): Promise<AtlassianJiraProject[]> => {
    const site = await connectedSite('jira')
    if (!site) {
      throw new Error('The Atlassian connection is not usable. Sign in again in Settings → Integrations.')
    }
    const page = await atlassianRequest(
      {
        product: 'jira',
        cloudId: site.cloudId,
        path: '/rest/api/3/project/search',
        query: { maxResults: '200', orderBy: 'name' },
      },
      jiraProjectPageSchema,
    )
    return page.values
  })
}

const jiraProjectPageSchema = z.object({
  values: z.array(z.object({ key: z.string(), name: z.string() })),
})
