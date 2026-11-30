<script lang="ts">
  /**
   * "Where it runs", a submenu of an installed MCP server's menu
   * (docs/plans/project-mcp-servers.md): a check for each project and codebase
   * of the host, and "All projects" above them. `mcpCheckChange` turns a check
   * into the switch or the move it needs. The menu stays open, so a person
   * checks several places in one visit.
   */
  import { FolderGit2, Layers, MapPin } from "@lucide/svelte";
  import type { Integration } from "@solus/contracts/integration-types";
  import { COMMAND_ADMIN_ONLY } from "@solus/contracts/integrations/command-server";
  import { availabilityLabel, isCheckedIn, isForAllProjects, mayMakeChange, mcpAllProjectsChange, mcpCheckChange, type McpPlaceChoice } from "@solus/client-core/mcp-scope";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import { applyCheckChange } from "./lib/mcp-place-actions";

  interface Props {
    serverId: string;
    integration: Integration;
    /** The projects and codebases of the host, each with the server's switch there. */
    choices: McpPlaceChoice[];
    isDisabled: boolean;
    /** The person is `host.admin`: only they widen where a command runs. */
    mayRunCommands: boolean;
  }

  let { serverId, integration, choices, isDisabled, mayRunCommands }: Props = $props();

  const label = $derived(availabilityLabel(integration, choices));
  const isForAll = $derived(isForAllProjects(integration));
  const isAllChecked = $derived(isForAll && choices.every((choice) => choice.isOn));
  const allChange = $derived(mcpAllProjectsChange(choices));
  const mayCheckAll = $derived(!isAllChecked && mayMakeChange(integration, allChange, mayRunCommands));
</script>

<DropdownMenu.Sub>
  <DropdownMenu.SubTrigger disabled={isDisabled}>
    <MapPin size={14} />
    <span class="shrink-0">Where it runs</span>
    <span class="min-w-0 flex-1 truncate pl-3 text-right text-(--solus-text-tertiary)">{label}</span>
  </DropdownMenu.SubTrigger>
  <DropdownMenu.SubContent collisionPadding={8} class="max-h-[min(24rem,var(--bits-dropdown-menu-content-available-height,24rem))] w-[min(16rem,calc(100vw-2rem))] overflow-y-auto">
    <!-- "All projects" checks every place, new projects too. -->
    <!-- The getter is the host's answer: a check shows once the change is saved, and a failed one never shows. -->
    <DropdownMenu.CheckboxItem bind:checked={() => isAllChecked, () => { void applyCheckChange(serverId, integration, allChange); }}
      indeterminate={isForAll && !isAllChecked} closeOnSelect={false}
      disabled={isDisabled || !mayCheckAll} title={!isAllChecked && !mayCheckAll ? COMMAND_ADMIN_ONLY : undefined}>
      <Layers size={14} class="text-(--solus-text-tertiary)" />All projects
    </DropdownMenu.CheckboxItem>
    {#if choices.length}
      <DropdownMenu.Separator />
      {#each choices as choice (choice.kind + choice.id)}
        {@const isChecked = isCheckedIn(integration, choice)}
        {@const change = mcpCheckChange(integration, choices, choice, !isChecked)}
        {@const mayChange = mayMakeChange(integration, change, mayRunCommands)}
        <DropdownMenu.CheckboxItem bind:checked={() => isChecked, () => { void applyCheckChange(serverId, integration, change); }}
          closeOnSelect={false} disabled={isDisabled || !mayChange} title={mayChange ? undefined : COMMAND_ADMIN_ONLY}>
          {#if choice.kind === "project"}<ProjectFavicon projectKey={choice.id} class="size-3.5 shrink-0" />
          {:else}<FolderGit2 size={14} class="text-(--solus-text-tertiary)" />{/if}
          <span class="min-w-0 truncate pr-4">{choice.name}</span>
        </DropdownMenu.CheckboxItem>
      {/each}
    {/if}
  </DropdownMenu.SubContent>
</DropdownMenu.Sub>
