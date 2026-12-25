<script lang="ts">
  import { Ellipsis, FlaskConical, LoaderCircle, X } from "@lucide/svelte";
  import type { FoundPlace, FoundServer, IntegrationFoundChange } from "@solus/contracts/integration-types";
  import { FoundServerLabels, foundDeleteQuestion, type FoundFileAction } from "@solus/contracts/integrations/found-server-labels";
  import type { FoundTest } from "../../contexts/mcp";
  import { Checkbox } from "../ui/checkbox";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import McpConfirmPopover from "./McpConfirmPopover.svelte";
  import McpFoundFileItems from "./McpFoundFileItems.svelte";
  import McpFoundSourceLogo from "./McpFoundSourceLogo.svelte";
  import McpServerIcon from "./McpServerIcon.svelte";
  import { MiddleTruncate } from "../ui/middle-truncate";

  interface Props {
    server: FoundServer;
    hostLabel: string;
    isOffline: boolean;
    selectable: boolean;
    canSelect: boolean;
    checked: boolean;
    onSelect: (checked: boolean) => void;
    error?: string;
    isAdding: boolean;
    isChanging: boolean;
    mayChange: boolean;
    canOpenFiles: boolean;
    test: FoundTest | undefined;
    onReview: (server: FoundServer) => void;
    onTest: (server: FoundServer) => void;
    onCloseTest: (server: FoundServer) => void;
    onOpen: (place: FoundPlace) => void;
    onChange: (server: FoundServer, place: FoundPlace, change: IntegrationFoundChange) => Promise<string | null>;
  }
  let { server, hostLabel, isOffline, selectable, canSelect, checked, onSelect, error, isAdding, isChanging, mayChange, canOpenFiles, test, onReview, onTest, onCloseTest, onOpen, onChange }: Props = $props();

  const labels = $derived(new FoundServerLabels(server, hostLabel));
  const url = $derived(server.transport && server.transport.kind !== "stdio" ? server.transport.url : "");
  const detail = $derived(labels.unsupported ?? labels.target);
  const canTest = $derived(mayChange && server.state !== "unsupported");
  let menuTriggerEl = $state<HTMLElement | null>(null);
  let deleting = $state<FoundFileAction | null>(null);
  let isConfirming = $state(false);
  let changeError = $state("");

  async function act(action: FoundFileAction) {
    changeError = "";
    if (action.change === "delete") {
      deleting = action;
      requestAnimationFrame(() => { isConfirming = true; });
      return;
    }
    changeError = (await onChange(server, action.place, action.change)) ?? "";
  }

  async function confirmDelete() {
    if (!deleting) return;
    const error = await onChange(server, deleting.place, "delete");
    if (error) changeError = error;
    else isConfirming = false;
  }
</script>

<li class="-mx-2 flex min-w-0 flex-col rounded-md px-2 py-1.5 transition-colors duration-100 {checked ? 'bg-muted/60' : 'hover:bg-muted/50'}" data-testid="mcp-found-row" data-found-id={server.foundId}>
  <div class="flex min-w-0 items-center gap-3">
    {#if selectable}
      {#if canSelect}
        <Checkbox {checked} onCheckedChange={onSelect} disabled={isOffline || isAdding || isChanging} aria-label="Select {server.name} {detail}" />
      {:else}
        <span class="size-4 shrink-0" aria-hidden="true"></span>
      {/if}
    {/if}
    <div class="flex min-w-0 flex-1 items-center gap-3.5 {server.state === 'unsupported' ? 'opacity-55' : ''}">
      <McpServerIcon name={server.name} {url} />
      <div class="flex min-w-0 flex-1 flex-col @min-[44rem]/mcp:grid @min-[44rem]/mcp:grid-cols-2 @min-[44rem]/mcp:items-center @min-[44rem]/mcp:gap-4">
        <p class="flex min-w-0 items-center gap-1.5 text-workspace-chrome leading-5 font-medium text-foreground">
          <span class="truncate" title={server.name}>{server.name}</span>
          {#each labels.sources as source (source.label)}<McpFoundSourceLogo {source} />{/each}
        </p>
        {#if labels.unsupported}
          <p class="truncate text-chrome-dense leading-5 text-muted-foreground" title={detail}>{detail}</p>
        {:else}
          <MiddleTruncate value={detail} class="flex text-chrome-dense leading-5 text-muted-foreground {server.transport?.kind === 'stdio' ? 'font-mono' : ''}" />
        {/if}
      </div>
    </div>
    <div class="flex shrink-0 items-center justify-end gap-3 @min-[44rem]/mcp:w-40">
      {#if server.state === "new" || server.state === "changed"}
        <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" disabled={isOffline || isAdding}
          onclick={() => onReview(server)} aria-label={server.state === "new" ? `Add ${server.name}` : `Review the change of ${server.name}`}>
          {server.state === "new" ? "Add" : "Review change"}
        </Button>
      {:else}
        <span class="shrink-0 text-chrome-dense text-muted-foreground">{labels.state}</span>
      {/if}
      {#if mayChange}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Button {...props} bind:ref={menuTriggerEl} variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground pointer-coarse:tap-area" disabled={isOffline || isChanging} aria-label="More actions for {server.name}">
                {#if isChanging}<LoaderCircle size={16} class="animate-spin motion-reduce:animate-none" />{:else}<Ellipsis size={16} />{/if}
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(18rem,calc(100vw-2rem))]">
            <DropdownMenu.Item disabled={!canTest || test?.kind === "running"} onSelect={() => onTest(server)}><FlaskConical size={14} />Test and show tools</DropdownMenu.Item>
            <McpFoundFileItems {server} showTurnOff {canOpenFiles} {onOpen} onAction={act} />
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        <McpConfirmPopover bind:open={isConfirming} anchor={menuTriggerEl} title="{deleting?.label ?? 'Delete'}?"
          text={deleting ? foundDeleteQuestion(server.name, deleting.place) : ""} action="Delete" busyAction="Deleting…"
          isBusy={isChanging} error={changeError} onConfirm={confirmDelete} />
      {/if}
    </div>
  </div>
  {#if (changeError || error) && !isConfirming}
    <p role="alert" class="pt-2 pl-[46px] text-chrome-dense text-(--solus-status-error)">{changeError || error}</p>
  {/if}
  {#if test}
    <div class="mt-2 ml-[46px] flex min-w-0 flex-col gap-1.5 rounded-lg bg-muted/60 px-3 py-2.5" aria-live="polite">
      <div class="flex items-center justify-between gap-3">
        <p class="text-chrome-dense font-medium text-(--solus-text-secondary)">
          {#if test.kind === "running"}Starting {server.name} to read its tools…{:else if test.kind === "failed"}The test failed{:else}{test.tools.length} {test.tools.length === 1 ? "tool" : "tools"}{/if}
        </p>
        <Button variant="ghost" size="icon-sm" class="-my-1 shrink-0 text-muted-foreground pointer-coarse:tap-area" onclick={() => onCloseTest(server)} aria-label="Close the test of {server.name}"><X size={14} /></Button>
      </div>
      {#if test.kind === "failed"}
        <p role="alert" class="break-words text-chrome-dense text-(--solus-status-error)">{test.message}</p>
      {:else if test.kind === "tools"}
        <ul class="flex flex-col gap-1">
          {#each test.tools as tool (tool.name)}
            <li class="flex min-w-0 items-baseline gap-2 text-chrome-dense">
              <span class="shrink-0 font-mono text-foreground">{tool.name}</span>
              <span class="truncate text-muted-foreground" title={tool.description}>{tool.description}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</li>
