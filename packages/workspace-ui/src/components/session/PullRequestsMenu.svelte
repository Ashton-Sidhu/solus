<script lang="ts">
  import { localApi } from "@solus/client-core/local-api";
  import {
    ExternalLink as ExternalLinkIcon,
    Plus as PlusIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Button } from "../ui/button";
  import { pullRequestMenuRows } from "./lib/pull-requests-menu";
  import type { PrChoice } from "./lib/sidebar-rows";

  interface Props {
    choices: readonly PrChoice[];
    onOpen: (choice: PrChoice) => void;
    onUnlink?: (choice: PrChoice) => (() => void) | null;
    onLink?: () => void;
  }
  let { choices, onOpen, onUnlink, onLink }: Props = $props();

  const rows = $derived(pullRequestMenuRows(choices));
  const firstSettled = $derived(rows.findIndex((row) => row.isSettled));

  function openOnWeb(choice: PrChoice) {
    const pageUrl = choice.url ?? choice.pullRequest?.url;
    if (pageUrl) void localApi.openExternal(pageUrl);
  }
</script>

<div class="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1 text-xs text-(--solus-text-tertiary)">
  <span class="font-medium">Pull requests</span>
  {#if rows.length}<span class="tabular-nums">{rows.length}</span>{/if}
</div>
{#each rows as row, index (row.key)}
  {@const StateIcon = row.badge?.Icon ?? GitPullRequestIcon}
  {@const unlink = onUnlink?.(row.choice) ?? null}
  {@const pageUrl = row.choice.url ?? row.choice.pullRequest?.url}
  {#if index === firstSettled && index > 0}
    <DropdownMenu.Separator />
  {/if}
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
{#if onLink}
  {#if rows.length}<DropdownMenu.Separator />{/if}
  <DropdownMenu.Item class="text-workspace-chrome" onSelect={onLink}>
    <PlusIcon />
    Link pull request…
  </DropdownMenu.Item>
{/if}
