import type { AppActionRunner } from '../data/notifications/run-action'
import type { AppDeployments } from './deployments/app-deployments'
import { uiIdentityOf, type Apps } from './apps'

export interface AppNotificationActionDeps {
  apps: Pick<Apps, 'record' | 'callOperation'>
  deployments: Pick<AppDeployments, 'callOperation'>
}

export function appNotificationActions({ apps, deployments }: AppNotificationActionDeps): AppActionRunner {
  return async (actor, { appId, isPublished, operation, input }) => {
    const authority = { principal: actor.principal, actor }
    const caller = { kind: 'ui' as const, ...uiIdentityOf(authority) }
    if (!isPublished) {
      await apps.callOperation(appId, operation, input, caller, authority)
      return
    }
    const app = await apps.record(authority, appId)
    await deployments.callOperation(app.id, { operation, input, caller })
  }
}
