<script lang="ts">
  import { untrack } from "svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getPullRequestsContext, getWorkspaceContext } from "../../contexts";
  import { sessionPullRequestsStore } from "../../contexts/prs/session-pull-requests.store.svelte";
  import LinkedPrSortOptions from "./LinkedPrSortOptions.svelte";
  import { localApi } from "@solus/client-core/local-api";
  import {
    ArrowDownUp,
    ExternalLink as ExternalLinkIcon,
    Plus as PlusIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Button } from "../ui/button";
  import { linkedPrSortLabels, pullRequestMenuRows } from "./lib/pull-requests-menu";
  import type { PrChoice } from "./lib/sidebar-rows";

  interface Props {
    serverId: string | null;
    choices: readonly PrChoice[];
    onOpen: (choice: PrChoice) => void;
    onUnlink?: (choice: PrChoice) => (() => void) | null;
    onLink?: () => void;
  }
  let { serverId, choices, onOpen, onUnlink, onLink }: Props = $props();

  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const list = $derived(pullRequestMenuRows(choices, sessionPullRequestsStore.sort));
  const choiceKeys = $derived(
    choices.length > 1 ? choices.map((choice) => `${choice.targetScope}#${choice.number}`).join("\n") : null,
  );
  let sorting = $state(false);
  let sortTrigger = $state<HTMLDivElement | null>(null);

  $effect(() => {
    const host = serverId;
    if (!host || !choiceKeys) return;
    return untrack(() => pullRequests.projects.wantLinkedPrs(
      serverConnections.apiFor(host), host, session.ctxForEnvironment("~", null),
      choices.map(({ targetScope, number }) => ({ targetScope, number })),
    ));
  });

  function openOnWeb(choice: PrChoice) {
    const pageUrl = choice.url ?? choice.pullRequest?.url;
    if (pageUrl) void localApi.openExternal(pageUrl);
  }
</script>

<div class="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1 text-xs text-(--solus-text-tertiary)">
  <span class="font-medium">Pull requests</span>
  {#if list.items.length}<span class="tabular-nums">{list.items.length}</span>{/if}
</div>
{#each list.items as row (row.key)}
  {@const StateIcon = row.badge?.Icon ?? GitPullRequestIcon}
  {@const unlink = onUnlink?.(row.choice) ?? null}
  {@const pageUrl = row.choice.url ?? row.choice.pullRequest?.url}
  <DropdownMenu.Item
    class="group/pr items-start text-workspace-chrome"
    textValue={`${row.reference} ${row.title}`}
    title={`Open ${row.reference} ${row.title}`}
    aria-label={`${row.title}, ${row.reference}, ${row.stateLabel}${unlink ? "" : ", on this branch"}`}
    onclick={(event) => {
      if (!event.metaKey || !pageUrl) return;
      event.preventDefault();
      openOnWeb(row.choice);
    }}
    onkeydown={(event) => {
      if (!unlink || (event.key !== "Delete" && event.key !== "Backspace")) return;
      event.preventDefault();
      unlink();
    }}
    onSelect={() => onOpen(row.choice)}
  >
    <span
      class="mt-0.5 flex size-4 shrink-0 items-center justify-center"
      style:color={row.badge?.tone ?? "var(--muted-foreground)"}
      title={row.stateLabel}
      aria-hidden="true"
    >
      <StateIcon size={14} />
    </span>
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="truncate {row.isSettled ? 'text-muted-foreground' : 'text-foreground'}">{row.title}</span>
      <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span class="shrink-0 tabular-nums">{row.reference}</span>
        {#if !unlink}
          <span aria-hidden="true">·</span>
          <span class="truncate">on this branch</span>
        {/if}
      </span>
    </span>
    <span class="hidden shrink-0 items-center gap-0.5 self-center group-hover/pr:flex group-data-highlighted/pr:flex group-focus-within/pr:flex pointer-coarse:flex">
      {#if pageUrl}
        <Button
          variant="ghost"
          size="icon-xs"
          tabindex={-1}
          class="size-6 text-muted-foreground hover:text-foreground"
          aria-label={`Open ${row.reference} on the web`}
          title="Open on the web"
          onpointerdown={(event) => event.stopPropagation()}
          onclick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openOnWeb(row.choice);
          }}
        >
          <ExternalLinkIcon size={12} aria-hidden="true" />
        </Button>
      {/if}
      {#if unlink}
        <Button
          variant="ghost"
          size="icon-xs"
          tabindex={-1}
          class="size-6 text-muted-foreground hover:text-(--solus-status-error)"
          aria-label={`Unlink ${row.reference}`}
          title="Unlink (Delete)"
          onpointerdown={(event) => event.stopPropagation()}
          onclick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            unlink();
          }}
        >
          <XIcon size={12} aria-hidden="true" />
        </Button>
      {/if}
    </span>
  </DropdownMenu.Item>
{/each}
{#if list.items.length && (list.canSort || onLink)}<DropdownMenu.Separator />{/if}
{#if list.canSort}
  <DropdownMenu.Sub bind:open={sorting}>
    <DropdownMenu.SubTrigger bind:ref={sortTrigger} class="text-workspace-chrome">
      <ArrowDownUp />
      Sort
      <span class="ml-auto text-chrome-dense text-muted-foreground">{linkedPrSortLabels[sessionPullRequestsStore.sort]}</span>
    </DropdownMenu.SubTrigger>
    <DropdownMenu.SubContent class="min-w-48 text-workspace-chrome">
      <LinkedPrSortOptions onSelect={() => {
        sorting = false;
        sortTrigger?.focus();
      }} />
    </DropdownMenu.SubContent>
  </DropdownMenu.Sub>
{/if}
{#if onLink}
  <DropdownMenu.Item class="text-workspace-chrome" onSelect={onLink}>
    <PlusIcon />
    Link pull request…
  </DropdownMenu.Item>
{/if}
