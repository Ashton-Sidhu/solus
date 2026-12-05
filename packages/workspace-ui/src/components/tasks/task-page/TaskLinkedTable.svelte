<script lang="ts">
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import type { IssueLink, IssueLinkKind } from "@solus/contracts/task-types";
  import { Pin as PinIcon } from "@lucide/svelte";
  import ArtifactView from "../../artifact/ArtifactView.svelte";
  import { ChevronRight as CaretRightIcon } from "@lucide/svelte";
  import {
    linkedTableLinks,
    linkFilters,
    linkGroups,
    linkRow,
  } from "./lib/task-page";

  interface Props {
    links: IssueLink[];
    onOpen: (link: IssueLink) => void;
    onUnlink: (link: IssueLink) => void;
    onAdd: (() => void) | null;
    stacked?: boolean;
    artifactHtml?: (link: IssueLink) => string | null;
    onExpandArtifact?: (link: IssueLink) => void;
    previewsEnabled?: boolean;
    onAttachArtifact?: (link: IssueLink) => Promise<void>;
    attachLabel?: string;
    onPin?: (link: IssueLink, pinned: boolean) => void;
  }

  let {
    links: allLinks,
    onOpen,
    onUnlink,
    onAdd,
    stacked = false,
    artifactHtml,
    onExpandArtifact,
    previewsEnabled = true,
    onAttachArtifact,
    attachLabel = "Attach preview",
    onPin,
  }: Props = $props();

  let attachingKey = $state<string | null>(null);

  async function attach(row: { key: string; link: IssueLink }) {
    if (!onAttachArtifact || attachingKey) return;
    attachingKey = row.key;
    try {
      await onAttachArtifact(row.link);
    } finally {
      attachingKey = null;
    }
  }

  const links = $derived(linkedTableLinks(allLinks));

  const CAP = 6;
  let filter = $state<IssueLinkKind | null>(null);
  let expanded = $state(false);
  let previewKey = $state<string | null>(null);

  const filters = $derived(linkFilters(links));
  const rows = $derived(
    links.filter((link) => filter === null || link.kind === filter).map((link) => linkRow(link)),
  );
  const shown = $derived(expanded ? rows : rows.slice(0, CAP));
  const groups = $derived(
    linkGroups(links.filter((link) => filter === null || link.kind === filter)),
  );

  function togglePreview(row: { key: string; link: IssueLink }) {
    if (previewKey === row.key) {
      previewKey = null;
      return;
    }
    previewKey = row.key;
    onExpandArtifact?.(row.link);
  }
</script>

{#if stacked}
  <div class="flex flex-col gap-4 pt-3.5">
    {#if filters.length > 1}
      <div class="flex flex-wrap gap-[7px]">
        {#each filters as item (item.label)}
          {@const active = item.kind === filter}
          <button
            type="button"
            class="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 px-[13px] [-webkit-tap-highlight-color:transparent] {active
              ? 'bg-[color-mix(in_oklch,var(--primary)_14%,transparent)] font-medium text-[color-mix(in_oklch,var(--primary)_82%,var(--foreground))]'
              : 'bg-transparent text-muted-foreground shadow-[shadow:var(--elev-ring)]'}"
            aria-pressed={active}
            onclick={() => (filter = item.kind)}
          >
            {item.label}
            <span class="font-mono text-xs tabular-nums opacity-70">{item.count}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if groups.length}
      {#each groups as group (group.kind)}
        <div class="flex flex-col gap-2">
          <span
            class="pl-0.5 font-normal tracking-[0.12em] text-muted-foreground uppercase"
            >{group.label}</span
          >
          <div
            class="flex flex-col overflow-hidden rounded-xl bg-card shadow-[shadow:var(--elev-ring)] [&>*+*]:border-t [&>*+*]:border-[var(--hairline)]"
          >
            {#each group.rows as row (row.key)}
              <div
                class="flex h-[52px] cursor-pointer items-center gap-[11px] px-[13px] active:bg-[var(--wash-1)] [-webkit-tap-highlight-color:transparent]"
                role="button"
                tabindex="0"
                onclick={() => onOpen(row.link)}
                onkeydown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(row.link);
                  }
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="0.875"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="shrink-0 text-muted-foreground opacity-60"
                  aria-hidden="true"><path d={row.icon} /></svg
                >
                <span class="min-w-0 flex-1 truncate font-medium">{row.label}</span>
                {#if row.meta}
                  <span class="shrink-0 text-muted-foreground">{row.meta}</span>
                {/if}
                <button
                  type="button"
                  class="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted-foreground opacity-60 active:bg-[var(--wash-2)] [-webkit-tap-highlight-color:transparent]"
                  onclick={(e) => {
                    e.stopPropagation();
                    onUnlink(row.link);
                  }}
                  aria-label="Unlink {row.label}"
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="0.875"
                    stroke-linecap="round"
                    aria-hidden="true"><path d="M3.6 3.6l6.8 6.8M10.4 3.6l-6.8 6.8" /></svg
                  >
                </button>
                <CaretRightIcon
                  size={15}
                  class="shrink-0 text-muted-foreground opacity-55"
                />
              </div>
            {/each}
          </div>
        </div>
      {/each}
    {:else}
      <div class="px-1 py-3.5 text-muted-foreground">
        Nothing linked yet. Attach docs, plans or automations to keep this issue's context in one
        place.
      </div>
    {/if}
  </div>
{:else}
<div class="text-xs flex flex-col gap-[7px] pt-[26px]">
  <div class="flex items-center gap-2">
    <span class="text-xs font-normal text-muted-foreground uppercase">
      Linked
    </span>
    <span class="tabular-nums text-muted-foreground opacity-70">
      {links.length}
    </span>
    <span class="h-px w-2.5 bg-[var(--hairline)]" aria-hidden="true"></span>
    {#each filters as item (item.label)}
      {@const active = item.kind === filter}
      <button
        type="button"
        class="flex h-[22px] cursor-pointer items-center gap-[5px] rounded-md px-2 transition-colors hover:text-foreground {active
 ? 'bg-[var(--wash-2)] text-foreground'
 : 'text-muted-foreground'}"
        onclick={() => (filter = item.kind)}
      >
        {item.label}
        <span class="tabular-nums opacity-55">{item.count}</span>
      </button>
    {/each}
    <span class="h-px flex-1 bg-[var(--hairline)]" aria-hidden="true"></span>
    {#if onAdd}
      <button
        type="button"
        class="flex h-[22px] cursor-pointer items-center gap-1.5 rounded-md px-2 font-medium text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground"
        onclick={onAdd}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 14 14"
          fill="none"
          stroke="currentColor"
          stroke-width="0.875"
          stroke-linecap="round"
          aria-hidden="true"><path d="M7 2.6v8.8M2.6 7h8.8" /></svg
        >
        Link
      </button>
    {/if}
  </div>

  <div class="flex flex-col">
    {#if rows.length}
      <div
        class="flex h-6 items-center gap-[11px] border-b-[.5px] border-[var(--hairline)] px-1"
        aria-hidden="true"
      >
        <span class="w-3.5 shrink-0"></span>
        <span
          class="min-w-0 flex-1 font-normal text-muted-foreground uppercase opacity-75"
        >
          Item
        </span>
        <span
          class="w-[92px] shrink-0 font-normal text-muted-foreground uppercase opacity-75"
        >
          Kind
        </span>
        <span
          class="w-[88px] shrink-0 text-right font-normal text-muted-foreground uppercase opacity-75"
        >
          Status
        </span>
      </div>
      {#each shown as row (row.key)}
        <div
          class="group flex h-[33px] cursor-pointer items-center gap-[11px] border-b-[.5px] border-[color-mix(in_oklch,var(--hairline)_60%,transparent)] px-1 transition-colors hover:bg-[var(--wash-1)]"
          role="button"
          tabindex="0"
          onclick={() => onOpen(row.link)}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpen(row.link);
            }
          }}
        >
          <span
            class="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground opacity-50"
          >
            <svg
              width="12.5"
              height="12.5"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              stroke-width="0.875"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"><path d={row.icon} /></svg
            >
          </span>
          <span class="flex min-w-0 flex-1 items-center gap-2">
            {#if row.ref}
              <span
                class="shrink-0 tabular-nums text-muted-foreground opacity-60"
              >
                {row.ref}
              </span>
            {/if}
            <span class="min-w-0 truncate">{row.label}</span>
          </span>
          <span class="w-[92px] shrink-0 whitespace-nowrap text-muted-foreground opacity-70">
            {row.kindLabel}
          </span>
          <span
            class="flex w-[88px] shrink-0 items-center justify-end gap-1.5 whitespace-nowrap text-muted-foreground opacity-75"
          >
            <span class="truncate">{row.meta}</span>
            {#if row.isArtifact && onPin}
              {@const pinned = row.link.pinned === true}
              <button
                type="button"
                class="flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded transition-opacity hover:bg-[var(--wash-2)] hover:text-foreground {pinned
 ? 'text-foreground'
 : 'opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100'}"
                onclick={(e) => {
                  e.stopPropagation();
                  onPin(row.link, !pinned);
                }}
                title={pinned ? "Stop opening this issue with this render" : "Open this issue with this render"}
                aria-label={pinned ? `Unpin ${row.label}` : `Pin ${row.label}`}
                aria-pressed={pinned}
                data-testid="task-artifact-pin"
              >
                <PinIcon size={10} fill={pinned ? "currentColor" : "none"} />
              </button>
            {/if}
            {#if row.isArtifact}
              {@const previewing = previewKey === row.key}
              <button
                type="button"
                class="flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded transition-opacity hover:bg-[var(--wash-2)] hover:text-foreground {previewing
 ? 'text-foreground'
 : 'opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100'}"
                onclick={(e) => {
                  e.stopPropagation();
                  togglePreview(row);
                }}
                title={previewing ? "Hide preview" : "Preview here"}
                aria-label={previewing ? `Hide preview of ${row.label}` : `Preview ${row.label} here`}
                aria-expanded={previewing}
                data-testid="task-artifact-preview-toggle"
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="0.875"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="transition-transform {previewing ? 'rotate-180' : ''}"
                  aria-hidden="true"><path d="M3 5.2l4 4 4-4" /></svg
                >
              </button>
            {/if}
            <button
              type="button"
              class="flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-[var(--wash-2)] hover:text-foreground"
              onclick={(e) => {
                e.stopPropagation();
                onUnlink(row.link);
              }}
              title="Unlink"
              aria-label="Unlink {row.label}"
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 14 14"
                fill="none"
                stroke="currentColor"
                stroke-width="0.875"
                stroke-linecap="round"
                aria-hidden="true"><path d="M3.6 3.6l6.8 6.8M10.4 3.6l-6.8 6.8" /></svg
              >
            </button>
          </span>
        </div>
        {#if row.isArtifact && previewKey === row.key && previewsEnabled}
          {@const html = artifactHtml?.(row.link) ?? null}
          <div
            class="border-b-[.5px] border-[color-mix(in_oklch,var(--hairline)_60%,transparent)] px-1 py-2"
            data-testid="task-artifact-preview"
          >
            {#if html}
              <ArtifactView artifact={{ kind: "html", html }} skipMotion />
            {:else}
              <ContentSkeleton label="Loading artifact" preview />
            {/if}
            {#if onAttachArtifact}
              {@const attaching = attachingKey === row.key}
              <div class="flex items-center justify-end gap-2 pt-1.5">
                <span class="min-w-0 truncate text-muted-foreground opacity-70">
                  A still of the render is filed as a comment; the ticket gets it on the next sync.
                </span>
                <button
                  type="button"
                  class="flex h-[22px] shrink-0 cursor-pointer items-center rounded-md px-2 font-medium text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground disabled:cursor-default disabled:opacity-60"
                  onclick={() => void attach(row)}
                  disabled={attaching}
                  aria-busy={attaching}
                  data-testid="task-artifact-attach"
                >
                  {attaching ? "Rendering…" : attachLabel}
                </button>
              </div>
            {/if}
          </div>
        {/if}
      {/each}
      {#if rows.length > shown.length}
        <button
          type="button"
          class="flex h-[30px] cursor-pointer items-center px-1 text-muted-foreground hover:text-foreground"
          onclick={() => (expanded = true)}
        >
          Show all {rows.length}
        </button>
      {/if}
    {:else}
      <div class="px-1 py-3.5 text-muted-foreground">
        Nothing linked yet. Attach docs, plans or automations to keep this issue's context in one
        place.
      </div>
    {/if}
  </div>
</div>
{/if}
