<script lang="ts">
  import { getWorkspaceContext } from '../../contexts'
  import { PERMISSION_MODES, type AgentId, type AgentMetadata, type PermissionMode, type RunConfig } from '@solus/contracts/types'
  import { PERMISSION_MODE_DISPLAY } from '../../lib/permission-modes'
  import * as DropdownMenu from '../ui/dropdown-menu'
  import { workPolicy } from '../../contexts/policy/work-policy.svelte'
  import { CLAUDE_AUTO_RESTRICTION_TEXT } from '@solus/contracts/claude-auto-mode'
  import { managedModeDenial } from '@solus/contracts/managed-permission-modes'
  import { hosts } from '../../contexts/hosts/hosts.svelte'
  import { connectClaudeAutoRestriction } from './lib/claude-auto-restriction.svelte'
  import { pendingClone, runHost, workingPlace } from '../../contexts/workspace/run-location'
  import { pickClosesModelPicker } from './lib/picker-selection'

  const session = getWorkspaceContext()

  interface Props {
    tabId?: string;
    run?: RunConfig;
    onRun?: (next: RunConfig) => void;
    permissionMode: PermissionMode;
    provider: AgentId;
    lookupRun?: RunConfig;
    capabilities?: AgentMetadata['capabilities'];
    open?: boolean;
  }
  let { tabId, run, onRun, permissionMode, provider, lookupRun, capabilities, open = $bindable(false) }: Props = $props();

  const display = $derived(PERMISSION_MODE_DISPLAY[permissionMode])
  const supportsPermissions = $derived(capabilities?.permissions !== false)
  const supportsPlan = $derived(capabilities?.planMode !== false)
  const tabSession = $derived(onRun ? undefined : session.sessionFor(tabId ?? session.activeTabId))
  const policy = $derived(workPolicy(runHost((onRun ? run : tabSession?.run) ?? session.defaultRunConfig), tabSession?.organizationId))
  const autoRestriction = connectClaudeAutoRestriction(() => {
    if (!open || provider !== 'claude-code') return
    const serverId = runHost(lookupRun)
    if (!serverId) return
    const host = hosts.get(serverId)
    if (host.presence !== 'present') return
    const clone = pendingClone(lookupRun)
    const cwd = clone ? (clone.start.kind === 'worktree' ? clone.start.path : undefined) : workingPlace(lookupRun)?.path
    return { serverId, cwd, sessionId: tabSession?.id, connection: host.serverInfo }
  })
  const permissionOptions = $derived(PERMISSION_MODES.filter((mode) => mode !== 'plan' || supportsPlan))

  function selectPermissionMode(mode: PermissionMode) {
    if (onRun && run) onRun({ ...run, permissionMode: mode })
    else session.setPermissionMode(mode, tabId)
  }
</script>

<DropdownMenu.Sub bind:open>
  <DropdownMenu.SubTrigger
    class="ml-auto min-h-9 shrink-0 gap-1.5"
    disabled={!supportsPermissions}
    aria-label="Permission mode: {display.label}"
    data-picker-column="footer"
    data-picker-value="permission-mode"
    onpointermove={(event) => event.preventDefault()}
  >
    <display.icon class="text-(--solus-text-tertiary)" />
    <span class="whitespace-nowrap">{display.label}</span>
  </DropdownMenu.SubTrigger>
  <DropdownMenu.SubContent class="w-[min(18rem,calc(100vw-2rem))] text-start" side="right" align="end" sideOffset={4}>
    <DropdownMenu.RadioGroup value={permissionMode}>
      <DropdownMenu.GroupHeading>Permission mode</DropdownMenu.GroupHeading>
      {#each permissionOptions as mode (mode)}
        {@const option = PERMISSION_MODE_DISPLAY[mode]}
        {@const isChecked = permissionMode === mode}
        {@const restriction = mode === 'auto' ? autoRestriction.current : null}
        {@const denial = policy.modeDenial(mode)?.message ?? managedModeDenial(provider, capabilities, mode) ?? (restriction ? CLAUDE_AUTO_RESTRICTION_TEXT[restriction] : null)}
        <DropdownMenu.RadioItem value={mode} disabled={denial !== null} title={denial ?? undefined} closeOnSelect={pickClosesModelPicker('permission-mode')} class="h-auto gap-3 py-1.5 pl-1.5" onSelect={() => selectPermissionMode(mode)}>
          <span class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--solus-surface-hover) text-(--solus-text-tertiary)">
            <option.icon class="size-3.5" />
          </span>
          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="leading-tight {isChecked ? 'text-(--solus-text-primary)' : ''}">{option.label}</span>
            <span class="text-xs leading-tight text-(--solus-text-tertiary) {denial ? 'text-pretty' : 'truncate'}">{denial ?? option.description}</span>
          </span>
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.SubContent>
</DropdownMenu.Sub>
