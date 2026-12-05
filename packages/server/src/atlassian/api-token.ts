import type { AtlassianApiTokenInput } from '@solus/contracts/atlassian'
import {
  AtlassianApiTokenError,
  checkAtlassianApiToken,
  type AtlassianApiTokenCredential,
} from '@solus/contracts/atlassian-api-token'
import { createLogger } from '../logger'
import { usesAccountIntegration } from '../connection-credentials/connection-credentials'
import { persistCredential } from './token-store'

const log = createLogger('main', 'atlassian-api-token')

export async function connectWithApiToken(input: AtlassianApiTokenInput): Promise<AtlassianApiTokenCredential> {
  if (usesAccountIntegration()) throw new AtlassianApiTokenError('Connect Atlassian on your account website.')
  const credential = await checkAtlassianApiToken(input, { fetch })
  await persistCredential(credential)
  log.info('atlassian_api_token_connected', { cloudId: credential.cloudId, apiBase: credential.apiBase, products: credential.products })
  return credential
}
