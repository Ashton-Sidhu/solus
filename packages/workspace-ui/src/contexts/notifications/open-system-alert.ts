import { pairApprovalOfAlert } from '@solus/contracts/add-machine'
import type { SystemAlertTarget } from '@solus/contracts/notifications'
import { pairApprovalsStore } from '../connections/pair-approvals.store.svelte'
import { notificationHubStore } from './notification-hub.store.svelte'

export function openSystemAlert(target: SystemAlertTarget): void {
  const approval = pairApprovalOfAlert(target)
  if (approval) void pairApprovalsStore.review(approval.serverId, approval.requestId)
  else notificationHubStore.openAlert(target)
}
