<script lang="ts">
  import PanelSection from './PanelSection.svelte';
  import { ChevronDown, ArrowUpRight, Copy, Ellipsis, Globe, Bot, SquareTerminal, Square, Cable, Unplug, LoaderCircle, ExternalLink } from '@lucide/svelte';
  import * as DropdownMenu from '../ui/dropdown-menu';
  import * as Tooltip from '../ui/tooltip';
  import ProviderMark from '../ui/ProviderMark.svelte';
  import { providerMark, providerName } from '../insights/lib/provider';
  import { stopRefusalText, type ServerEndpoint } from '@solus/contracts/running-servers';
  import { SvelteMap } from 'svelte/reactivity';
  import { groupRunningServers, runningServerLabel, type RunningServers, type RunningServersRow } from '@solus/client-core/running-servers';
  import { hostSettingsStore } from '../../contexts/app/host-settings.store.svelte';
  import { hosts, getWorkspaceContext } from '../../contexts';
  import { browserStore } from '../../contexts/browser/browser.store.svelte';
  import { sessionListStore } from '../../contexts/workspace/session-list.store.svelte';
  import { liveSessionTitle } from '../../lib/sessionUtils';
  import { splitHostKey } from '@solus/client-core/host-key';
  import { requestInputFocus } from '../../lib/inputFocus';
  import { copyText, toasts } from '../../lib/toasts';

  let { hostId, currentSessionId, rows, otherCheckoutCount, isShowingOther, onToggleOther, initialRowCount, collapsed, onToggle, onResizePointerDown }: {
    hostId: string;
    currentSessionId?: string;
    rows: readonly RunningServersRow[];
    otherCheckoutCount: number;
    isShowingOther: boolean;
    onToggleOther: () => void;
    initialRowCount: number;
    collapsed: boolean;
    onToggle: () => void;
    onResizePointerDown: (event: PointerEvent) => void;
  } = $props();
  const workspace = getWorkspaceContext();
  const host = $derived(hosts.get(hostId));
  const forwardingEnabled = $derived(hostSettingsStore.configFor(host.id)?.previewTunnelEnabled !== false);
  let busy = $state<string | null>(null);
  let pendingAction = $state<string | null>(null);
  let expanded = $state(false);
  const groupOpen = new SvelteMap<string, boolean>();
  const groups = $derived(groupRunningServers(rows, currentSessionId));
  let autoReveal = $state(true);
  const sectionCollapsed = $derived(collapsed && !(autoReveal && groups[0]?.isCurrent));
  const extraRowCount = $derived(groups.length - initialRowCount);
  const visibleGroups = $derived(expanded ? groups : groups.slice(0, initialRowCount));

  function toggleSection() {
    if (sectionCollapsed === collapsed) onToggle();
    autoReveal = false;
  }

  function starterTitle(sessionId: string) {
    const listed = sessionListStore.listed(sessionId);
    return liveSessionTitle(sessionId, hostId, workspace)
      ?? (listed?.serverId === hostId ? listed.title || 'New session' : null);
  }

  async function openSession(sessionId: string, groupKey: string) {
    if (sessionId === currentSessionId) groupOpen.set(groupKey, true);
    const tabId = await workspace.revealSession(sessionId, hostId).catch(() => null);
    if (!tabId) workspace.notifySessionUnavailable();
  }

  async function external(server: RunningServers, endpoint: ServerEndpoint) {
    try { await server.openExternal(endpoint, { isLocalHost: host === hosts.device }); }
    catch (error) { toasts.error('Cannot open system browser', { description: error instanceof Error ? error.message : String(error) }); }
    finally { requestInputFocus(); }
  }
  async function forward(server: RunningServers, endpoint: ServerEndpoint) {
    pendingAction = `forward:${endpoint.endpointId}`;
    try {
      const forwarded = await server.forward(endpoint);
      toasts.success(`Port ${endpoint.port} forwarded`, { description: forwarded.url });
    }
    catch (error) { toasts.error('Cannot forward port', { description: error instanceof Error ? error.message : String(error) }); }
    finally { pendingAction = null; requestInputFocus(); }
  }
  async function stopForward(server: RunningServers, endpoint: ServerEndpoint, forwardId: string) {
    pendingAction = `forward:${endpoint.endpointId}`;
    try { await server.stopForward(forwardId); }
    catch (error) { toasts.error('Cannot stop forwarding', { description: error instanceof Error ? error.message : String(error) }); }
    finally { pendingAction = null; requestInputFocus(); }
  }

  async function open(server: RunningServers, endpoint: ServerEndpoint) {
    try {
      const key = await browserStore.open(hostId, { target: {
        kind: 'url', url: endpoint.url,
        projectRoot: server.location.projectRoot ?? undefined,
        worktreePath: server.location.worktreePath ?? undefined,
        branch: server.location.branch ?? undefined,
      }});
      workspace.openBrowser(splitHostKey(key).path, hostId);
    } catch (error) { toasts.error('Cannot open server', { description: error instanceof Error ? error.message : String(error) }); }
    finally { requestInputFocus(); }
  }

  async function copy(url: string) {
    if (await copyText(url)) toasts.success('Server URL copied');
    else toasts.error('Cannot copy the server URL');
  }

  async function stop(server: RunningServers, endpoint: ServerEndpoint) {
    busy = server.serverId;
    pendingAction = `stop:${endpoint.endpointId}`;
    try {
      const result = await server.stop();
      if (result.status === 'refused') toasts.error('The server cannot be stopped', { description: stopRefusalText(result.reason) });
    } catch (error) { toasts.error('Cannot stop server', { description: error instanceof Error ? error.message : String(error) }); }
    finally { busy = null; pendingAction = null; requestInputFocus(); }
  }
</script>

{#snippet sourceIcon(server: RunningServers)}
  {@const mark = providerMark(server.startedBy.kind === 'agent' ? server.startedBy.provider : undefined)}
  {@const Icon = server.startedBy.kind === 'terminal' ? SquareTerminal : server.startedBy.kind === 'agent' ? Bot : Globe}
  <span class="flex size-4 shrink-0 items-center justify-center text-(--solus-text-secondary)" aria-hidden="true">
    {#if mark}<ProviderMark {mark} size={14} transparent />{:else}<Icon size={16} />{/if}
  </span>
{/snippet}

{#snippet port(row: RunningServersRow, compact: boolean)}
  {@const { server, endpoint } = row}
  {@const forwarded = server.forwarded(endpoint)}
  {@const canExternal = server.canForward && (host === hosts.device || forwardingEnabled)}
  {@const pending = pendingAction?.endsWith(`:${endpoint.endpointId}`)}
  {@const label = runningServerLabel(row)}
  {@const provider = server.startedBy.kind === 'agent' ? server.startedBy.provider : undefined}
  <Tooltip.Root delayDuration={250} ignoreNonKeyboardFocus>
    <Tooltip.Trigger type="button" aria-label={`Open ${label} on port ${endpoint.port}`}
      class="flex min-h-8 cursor-pointer items-center gap-2 overflow-hidden rounded-md pr-0.5 pl-1.5 text-left text-(--solus-text-secondary) hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:outline-2 {compact ? 'shrink-0' : 'min-w-0 flex-1'}"
      onclick={(event) => void (canExternal && (event.metaKey || event.ctrlKey || event.shiftKey) ? external(server, endpoint) : open(server, endpoint))}
      onauxclick={(event) => { if (event.button === 1) { event.preventDefault(); void (canExternal ? external(server, endpoint) : open(server, endpoint)); } }}>
      {#if !compact}
        {@render sourceIcon(server)}
        <span class="min-w-0 flex-1 truncate">{label}</span>
      {/if}
      {#if forwarded}<Cable size={13} class="shrink-0 text-(--solus-accent)" />{/if}
      <span class="shrink-0 rounded-md bg-(--solus-surface-hover) px-1.5 py-0.5 font-mono text-chrome-dense tabular-nums text-(--solus-text-secondary)">:{endpoint.port}</span>
    </Tooltip.Trigger>
    <Tooltip.Content side="left" class="flex-col items-start gap-1 px-2 py-1.5">
      <span>Open {endpoint.url}</span>
      <span class="text-(--solus-text-secondary)">{providerName(provider) ?? server.sourceLabel} · {server.process.name} · {row.label}</span>
      {#if forwarded}<span>Forwarded to localhost:{forwarded.localPort}</span>{/if}
      {#if server.process.workingDirectory}<span class="break-all font-normal">{server.process.workingDirectory}</span>{/if}
    </Tooltip.Content>
  </Tooltip.Root>
  <DropdownMenu.Root>
    <DropdownMenu.Trigger aria-label={`Actions for port ${endpoint.port}`} disabled={pending}
      class="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--solus-text-tertiary) hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:outline-2 aria-expanded:bg-(--solus-surface-hover) aria-expanded:text-(--solus-text-primary) pointer-coarse:size-9">
      {#if pending}<LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />{:else}<Ellipsis size={16} />{/if}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" class="w-max max-w-72">
      <DropdownMenu.Label class="truncate">{label} · {row.label}</DropdownMenu.Label>
      <DropdownMenu.Item onSelect={() => void open(server, endpoint)}><Globe />Open in Solus</DropdownMenu.Item>
      {#if canExternal}
        <DropdownMenu.Item onSelect={() => void external(server, endpoint)}><ExternalLink />Open in browser</DropdownMenu.Item>
      {/if}
      <DropdownMenu.Item onSelect={() => void copy(forwarded?.url ?? endpoint.url)}>
        <Copy />{forwarded ? 'Copy forwarded URL' : 'Copy URL'}
      </DropdownMenu.Item>
      {#if server.canForward && host !== hosts.device && (forwarded || forwardingEnabled)}
        {#if forwarded}
          <DropdownMenu.Item onSelect={() => void stopForward(server, endpoint, forwarded.forwardId)}><Unplug />Stop forwarding localhost:{forwarded.localPort}</DropdownMenu.Item>
        {:else}
          <DropdownMenu.Item onSelect={() => void forward(server, endpoint)}><Cable />Forward to this computer</DropdownMenu.Item>
        {/if}
      {/if}
      {#if server.actions.canStop && host.me.may('host.admin')}
        <DropdownMenu.Separator />
        <DropdownMenu.Item variant="destructive" disabled={busy !== null} onSelect={() => void stop(server, endpoint)}><Square />Stop server</DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

<PanelSection title="Running servers" sectionId="servers" collapsed={sectionCollapsed} onToggle={toggleSection} {onResizePointerDown}>
  <section class="flex flex-col gap-0.5" aria-label="Running servers">
    {#each visibleGroups as group (group.key)}
      {@const { sessionId } = group}
      {@const title = sessionId && starterTitle(sessionId)}
      {@const first = group.rows[0]}
      {@const expandable = group.rows.length > 1 || (group.isCurrent && !!title)}
      {@const isOpen = groupOpen.get(group.key) ?? group.isCurrent}
      {@const count = group.rows.length === 1 ? '1 port' : `${group.rows.length} ports`}
      <div class="flex items-center">
        {#if sessionId && title}
          <Tooltip.Root delayDuration={250} ignoreNonKeyboardFocus>
            <Tooltip.Trigger type="button" aria-label={`Open session ${title}`} onclick={() => void openSession(sessionId, group.key)}
              class="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-0.5 overflow-hidden rounded-md pr-0.5 pl-1.5 text-left hover:bg-(--solus-surface-hover) focus-visible:outline-2">
              <span class="truncate">{title}</span>
              <ArrowUpRight size={12} class="shrink-0 text-(--solus-text-tertiary)" />
            </Tooltip.Trigger>
            <Tooltip.Content side="left" value={`Open session · ${title}`} />
          </Tooltip.Root>
        {/if}
        {#if expandable}
          <button type="button" aria-expanded={isOpen} aria-label={`${count} for ${title || runningServerLabel(first)}`}
            class="flex min-h-8 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md px-1.5 text-left text-(--solus-text-secondary) hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:outline-2 {title ? 'shrink-0' : 'min-w-0 flex-1'}"
            onclick={() => groupOpen.set(group.key, !isOpen)}>
            {#if !title}<span class="min-w-0 flex-1 truncate">{runningServerLabel(first)}</span>{/if}
            <span class="shrink-0 text-chrome-dense tabular-nums">{group.rows.length}</span>
            <ChevronDown size={14} class="shrink-0 {isOpen ? '' : '-rotate-90'}" />
          </button>
        {:else}
          {@render port(first, !!title)}
        {/if}
      </div>
      {#if expandable && isOpen}
        <div class="ml-2.5 border-l border-(--solus-container-border) pl-1">
          {#each group.rows as row (JSON.stringify([row.server.serverId, row.endpoint.endpointId]))}
            <div class="flex items-center">{@render port(row, false)}</div>
          {/each}
        </div>
      {/if}
    {/each}
    {#if extraRowCount > 0 || otherCheckoutCount > 0}
      <div class="flex items-center gap-3 px-1.5 pt-0.5 text-chrome-dense text-(--solus-text-tertiary)">
        {#if extraRowCount > 0}
          <button type="button" class="cursor-pointer rounded py-1 hover:text-(--solus-text-primary) focus-visible:outline-2" onclick={() => { expanded = !expanded; requestInputFocus(); }}>{expanded ? 'Show less' : `Show ${extraRowCount} more`}</button>
        {/if}
        {#if otherCheckoutCount > 0}
          <button type="button" class="cursor-pointer rounded py-1 hover:text-(--solus-text-primary) focus-visible:outline-2" onclick={() => { onToggleOther(); requestInputFocus(); }}>{isShowingOther ? 'Back to this session' : `${otherCheckoutCount} in other checkouts`}</button>
        {/if}
      </div>
    {/if}
  </section>
</PanelSection>
