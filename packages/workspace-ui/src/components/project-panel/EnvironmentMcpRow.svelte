<script lang="ts">
  /**
   * The MCP servers of the session's place (docs/plans/project-mcp-servers.md):
   * its codebase when it has one (decision 9), else its project. The count of
   * the servers that join its runs, and a menu with the switch of each server
   * for that place only, and "Manage in Settings". The row shows only when the
   * place has a server: not for a chat, a place with none, or before the host
   * answered. `EnvironmentSection` loads this module when the row shows, so the
   * MCP store stays off the first screen.
   */
  import { Blocks as McpIcon, Settings as SettingsIcon } from "@lucide/svelte";
  import { untrack } from "svelte";
  import type { IntegrationPlace } from "@solus/contracts/integration-types";
  import {
    isOnInScope,
    isOwnInScope,
    isReplacedInScope,
    joinsScope,
    mcpServersInScope,
    ownLabel,
  } from "@solus/client-core/mcp-scope";
  import { getWorkspaceContext } from "../../contexts";
  import { mcpStore } from "../../contexts/mcp";
  import { switchInScope } from "../settings/lib/mcp-place-actions";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import MenuRow from "./MenuRow.svelte";

  interface Props {
    serverId: string;
    /** The session's codebase, else its project folder. */
    place: IntegrationPlace;
  }
  let { serverId, place }: Props = $props();

  const session = getWorkspaceContext();
  let menuOpen = $state(false);
  let menuAnchor = $state<HTMLElement | null>(null);

  const hostState = $derived(mcpStore.integrations.states.get(serverId));
  const integrations = $derived(hostState?.integrations ?? []);
  const scope = $derived(mcpStore.places.scopeOf(serverId, place));
  const servers = $derived(scope ? mcpServersInScope(integrations, scope) : []);
  const onCount = $derived(
    scope
      ? servers.filter((integration) =>
          joinsScope(integration, integrations, scope),
        ).length
      : 0,
  );
  const isDisabled = $derived(
    !!hostState?.saving || !!hostState?.isDisconnected,
  );

  $effect(() => {
    const hostId = serverId;
    return untrack(() => mcpStore.integrations.watch(hostId));
  });
  $effect(() => {
    const hostId = serverId;
    const target = place;
    untrack(() => void mcpStore.places.ensure(hostId, target));
  });

  function manage() {
    if (!scope) return;
    const params =
      scope.kind === "codebase"
        ? { tab: "mcp" as const, codebase: scope.codebaseId }
        : { tab: "mcp" as const, projectCwd: scope.path };
    session.showPage({ name: "settings", params }, "click", "settings");
  }
</script>

{#if scope && servers.length > 0}
  <MenuRow
    item={{
      key: "mcp",
      label: "MCP servers",
      icon: McpIcon,
      phase: "idle",
      tooltip: hostState?.error
        ? hostState.error
        : `${onCount} of ${servers.length} MCP servers are on in ${scope.name}`,
    }}
    ariaLabel="MCP servers, {onCount} on in {scope.name}"
    onActivate={(event) => {
      if (menuOpen) {
        menuOpen = false;
        return;
      }
      menuAnchor = event.currentTarget;
      menuOpen = true;
    }}
  />
  <DropdownMenu.Root bind:open={menuOpen}>
    <DropdownMenu.Content
      customAnchor={menuAnchor}
      side="bottom"
      align="start"
      sideOffset={4}
      collisionPadding={8}
      onInteractOutside={(event) => {
        if (menuAnchor?.contains(event.target as Node | null))
          event.preventDefault();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        requestInputFocus();
      }}
      class="w-[min(18rem,calc(100vw-2rem))]"
    >
      <DropdownMenu.Label
        class="text-chrome-dense font-normal text-muted-foreground"
        >On in {scope.name}</DropdownMenu.Label
      >
      {#if hostState?.error}
        <p
          role="alert"
          class="px-2 py-1.5 text-chrome-dense text-(--solus-status-error)"
        >
          {hostState.error}
        </p>
      {/if}
      {#each servers as integration (integration.id)}
        {@const isReplaced = isReplacedInScope(
          integration,
          integrations,
          scope,
        )}
        {@const note = isReplaced
          ? "Replaced here"
          : isOwnInScope(integration, scope)
            ? ownLabel(scope)
            : scope.kind === "codebase" && integration.projectName
              ? integration.projectName
              : null}
        <!-- The menu stays open, so the person can switch more than one. -->
        <DropdownMenu.CheckboxItem
          closeOnSelect={false}
          disabled={isDisabled}
          bind:checked={
            () => isOnInScope(integration, scope),
            (isOn) => {
              void switchInScope(serverId, integration, scope, Boolean(isOn));
            }
          }
        >
          <span class="min-w-0 flex-1 truncate">{integration.name}</span>
          {#if note}
            <span
              class="max-w-[45%] shrink-0 truncate text-chrome-dense text-muted-foreground"
              >{note}</span
            >
          {/if}
        </DropdownMenu.CheckboxItem>
      {/each}
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={manage}
        ><SettingsIcon size={14} />Manage in Settings</DropdownMenu.Item
      >
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
