import { z } from 'zod'
import { delegationRefusalSchema } from '../uplink'
import { vaultErrorCodeSchema } from '../vault'

export const cloudApiErrorCodeSchema = z.enum([...new Set([
  'invalid_request', 'invalid_cursor', 'unauthenticated', 'forbidden', 'not_found', 'conflict', 'idempotency_conflict',
  'stale_version', 'version_required', 'payload_too_large', 'rate_limited', 'internal_error', 'unavailable',

  'cross_origin', 'outside_delegation', 'acting_host_is_target', 'invalid_ticket', 'invalid_host_credential',
  'not_a_member', 'not_settings_manager', 'not_project_editor',

  'organization_not_found', 'host_not_found', 'policy_not_found', 'project_not_found', 'turn_not_found', 'delegation_not_found',

  'host_registered_elsewhere', 'host_not_linked', 'host_owned_by_other_organization', 'machine_address_invalid', 'machine_address_required', 'policy_invalid',
  'refused_by_host_policy', 'managed_hosts_not_configured', 'managed_provisioning_failed',
  'tunnel_not_configured', 'tunnel_provisioning_failed', 'hook_inbox_unavailable', 'push_not_configured', 'push_delivery_failed',

  'service_not_found', 'service_installation_not_found', 'service_address_invalid', 'service_not_allowed',

  'run_not_found', 'run_session_not_found', 'run_session_conflict', 'run_session_busy', 'run_request_invalid',
  'run_limit_reached', 'outside_installation', 'project_ambiguous',

  'published_app_not_found', 'published_apps_not_configured', 'published_app_limit', 'published_app_subject_refused', 'published_app_failed', 'invalid_app_entry',

  ...delegationRefusalSchema.options,
  ...vaultErrorCodeSchema.options,
] as const)])
export type CloudApiErrorCode = z.infer<typeof cloudApiErrorCodeSchema>
