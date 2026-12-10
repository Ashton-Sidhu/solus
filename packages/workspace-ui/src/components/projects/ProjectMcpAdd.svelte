<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import { Plus as PlusIcon } from "@lucide/svelte";
  import type { ProjectMcpServer } from "@solus/contracts/shared-projects";
  import { getWorkspaceContext } from "../../contexts";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";
  import ProjectMcpPicker from "./ProjectMcpPicker.svelte";

  interface Props {
    item: ProjectItem;
    onAdd: (server: ProjectMcpServer) => Promise<string | null>;
    trigger?: Snippet<[HTMLButtonAttributes]>;
  }
  let { item, onAdd, trigger }: Props = $props();

  const workspace = getWorkspaceContext();
  const hostId = $derived(projectsStore.serverIdHere);
  let isOpen = $state(false);

  function openServers() {
    isOpen = false;
    workspace.showPage({ name: "settings", params: { tab: "mcp" } }, "click", "settings");
  }
</script>

<Popover.Root bind:open={isOpen}>
  <Popover.Trigger>
    {#snippet child({ props })}
      {#if trigger}
        {@render trigger({ ...props, disabled: !hostId })}
      {:else}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          class="-mr-2 text-muted-foreground hover:text-foreground pointer-coarse:tap-area"
          aria-label="Add an MCP server"
          title={hostId ? "Add an MCP server" : "Connect a host to add an MCP server"}
          disabled={!hostId}
        >
          <PlusIcon size={16} aria-hidden="true" />
        </Button>
      {/if}
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    data-solus-ui
    side="bottom"
    align={trigger ? "start" : "end"}
    sideOffset={6}
    collisionPadding={8}
    class="menu-surface z-[10002] w-[min(26rem,calc(100vw-2rem))] gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0"
  >
    {#if hostId}
      <ProjectMcpPicker serverId={hostId} hostName={projectsStore.hostNameHere} {item} {onAdd} onClose={() => (isOpen = false)} onOpenServers={openServers} />
    {/if}
  </Popover.Content>
</Popover.Root>
