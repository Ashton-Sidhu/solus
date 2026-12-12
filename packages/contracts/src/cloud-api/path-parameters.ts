import { z } from 'zod'
import { hostedAppIdSchema } from '../app-deployments'
import { workspaceInsightIdSchema } from '../solus-api/schemas'
import { keptFolderIdSchema } from '../kept-folders'
import { hostIdSchema } from '../uplink'
import { credentialKeySchema } from '../vault'

const resourceIdSchema = z.string().min(1).max(200)

export const cloudApiPathParameters = {
  organizationId: z.string().min(1).max(128),
  hostId: hostIdSchema,
  policyId: resourceIdSchema,
  projectId: resourceIdSchema,
  keptFolderId: keptFolderIdSchema,
  turnId: workspaceInsightIdSchema,
  userId: resourceIdSchema,
  credentialKey: credentialKeySchema,
  appId: hostedAppIdSchema,
}
