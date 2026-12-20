<script lang="ts">
  import { TriangleAlert as WarningIcon, X } from "@lucide/svelte";
  import type { HostLoadHide } from "@solus/client-core/host-load-notice";
  import { getWorkspaceContext } from "../../contexts";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import {
    hostLoadNoticesStore,
    type HostLoadNoticeEntry,
  } from "../../contexts/hosts/host-load-notices.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";

  const workspace = getWorkspaceContext();
  const notices = $derived(hostLoadNoticesStore.notices);
  let openHostId = $state<string | null>(null);

  async function openSession(hostId: string, sessionId: string): Promise<void> {
    openHostId = null;
    const tabId = await workspace.revealSession(sessionId, hostId).catch(() => null);
    if (!tabId) toasts.error("Could not open this session on the host.");
    requestInputFocus();
  }

  function hasOtherHost(hostId: string): boolean {
    return serversStore.executionServers.some((server) => server.id !== hostId);
  }

  async function moveSession(hostId: string, sessionId: string): Promise<void> {
    openHostId = null;
    const tabId = await workspace.revealSession(sessionId, hostId).catch(() => null);
    if (!tabId) {
      toasts.error("Could not open this session on the host.");
      requestInputFocus();
      return;
    }
    workspace.continuations.openPicker(tabId);
  }

  function hide(entry: HostLoadNoticeEntry, choice: HostLoadHide): void {
    openHostId = null;
    hostLoadNoticesStore.hide(entry, choice);
    requestInputFocus();
  }
</script>

{#if notices.length > 0}
  <div class="flex shrink-0 flex-col gap-1.5 px-3.5 pb-3" data-testid="host-load-notices">
    {#each notices as entry (entry.hostId)}
      <Popover.Root
        open={openHostId === entry.hostId}
        onOpenChange={(next) => { openHostId = next ? entry.hostId : null; if (!next) requestInputFocus(); }}
      >
        <div class="group/host-load relative [--host-load-color:color-mix(in_oklch,var(--warning)_45%,var(--foreground))] dark:[--host-load-color:color-mix(in_oklch,var(--warning)_85%,var(--foreground))]">
          <Popover.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                variant="ghost"
                size="xs"
                data-host-load={entry.hostId}
                class="w-full min-w-0 justify-start gap-1.5 overflow-hidden border-(--warning)/35 bg-(--warning)/10 pe-6 text-(--host-load-color) hover:bg-(--warning)/16 hover:text-(--host-load-color) aria-expanded:bg-(--warning)/16 aria-expanded:text-(--host-load-color) dark:hover:bg-(--warning)/24 any-pointer-coarse:h-11 any-pointer-coarse:pe-12 any-pointer-coarse:text-workspace-chrome"
              >
                <WarningIcon class="size-3.5 any-pointer-coarse:size-4" aria-hidden="true" />
                <span class="min-w-0 truncate">{entry.title}</span>
                {#if entry.headline}
                  <span class="ms-auto shrink-0 font-normal tabular-nums opacity-70">{entry.headline}</span>
                {/if}
              </Button>
            {/snippet}
          </Popover.Trigger>
          <Button
            variant="ghost"
            size="icon-xs"
            class="absolute inset-y-0 inset-e-0.5 my-auto size-5 rounded-md text-(--host-load-color) hover:bg-(--warning)/20 hover:text-(--host-load-color) dark:hover:bg-(--warning)/24 not-any-pointer-coarse:pointer-fine:opacity-0 group-hover/host-load:opacity-100 group-focus-within/host-load:opacity-100 any-pointer-coarse:size-11"
            aria-label={`Dismiss “${entry.title}” until it clears`}
            onclick={() => hide(entry, "untilClear")}
          >
            <X class="size-3 any-pointer-coarse:size-4" aria-hidden="true" />
          </Button>
        </div>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          class="max-h-(--bits-floating-available-height) w-96 max-w-(--bits-floating-available-width) gap-1 overflow-y-auto border border-border p-3 text-xs ring-0 lg:text-xs"
        >
          <Popover.Title class="text-sm">{entry.title}</Popover.Title>
          {#if entry.metrics.length > 0}
            <ul class="my-1.5 flex flex-col gap-2.5" data-testid="host-load-metrics">
              {#each entry.metrics as metric (metric.label)}
                <li>
                  <div class="flex items-baseline justify-between gap-2">
                    <span class="text-muted-foreground">{metric.label}</span>
                    <span class="font-medium tabular-nums">{metric.value}</span>
                  </div>
                  {#if metric.fill !== null}
                    <div class="relative mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true">
                      <div class="h-full rounded-full bg-(--warning)" style:width={`${metric.fill * 100}%`}></div>
                      {#if metric.limit !== null}
                        <div class="absolute -top-0.75 h-3 w-0.5 -translate-x-1/2 rounded-full bg-foreground/55" style:left={`${metric.limit * 100}%`}></div>
                      {/if}
                    </div>
                  {/if}
                  {#if metric.detail}
                    <div class="mt-1 text-[11px] text-muted-foreground">{metric.detail}</div>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
          {#if entry.agents.length}
            <div class="mb-1 flex flex-col gap-1 border-t border-border pt-2">
              <div class="font-medium">Largest agents</div>
              {#each entry.agents as agent}
                {@const target = agent.session}
                <div class="flex min-h-6 items-center gap-2">
                  {#if target}
                    <Button
                      variant="link"
                      size="xs"
                      class="h-auto min-w-0 shrink justify-start p-0 text-popover-foreground underline decoration-muted-foreground/50 underline-offset-2 any-pointer-coarse:min-h-10"
                      title={target.title}
                      onclick={() => openSession(entry.hostId, target.id)}
                    >
                      <span class="truncate">{target.title}</span>
                    </Button>
                  {/if}
                  <span class="shrink-0 text-muted-foreground">{agent.provider}</span>
                  <span class="ms-auto shrink-0 font-medium tabular-nums">{agent.value}</span>
                  {#if target && hasOtherHost(entry.hostId)}
                    <Button
                      variant="link"
                      size="xs"
                      class="h-auto shrink-0 p-0 text-popover-foreground any-pointer-coarse:min-h-10"
                      aria-label={`Move “${target.title}” to another host`}
                      onclick={() => moveSession(entry.hostId, target.id)}
                    >
                      Move
                    </Button>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
          <Popover.Description class="leading-[1.4] text-muted-foreground">{entry.description}</Popover.Description>
          <div class="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border pt-2">
            <span class="text-muted-foreground">Dismiss notice</span>
            <Button variant="link" size="xs" class="h-auto p-0 text-popover-foreground any-pointer-coarse:min-h-8" onclick={() => hide(entry, "untilClear")}>Until it clears</Button>
            <Button variant="link" size="xs" class="h-auto p-0 text-popover-foreground any-pointer-coarse:min-h-8" onclick={() => hide(entry, "hour")}>For 1 hour</Button>
            <Button variant="link" size="xs" class="h-auto p-0 text-popover-foreground any-pointer-coarse:min-h-8" onclick={() => hide(entry, "tomorrow")}>Until tomorrow</Button>
          </div>
        </Popover.Content>
      </Popover.Root>
    {/each}
  </div>
{/if}
