<script lang="ts">
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import { PinOff as PinOffIcon, PanelRight as PanelRightIcon } from "@lucide/svelte";
  import type { IssueLink } from "@solus/contracts/task-types";
  import ArtifactView from "../../artifact/ArtifactView.svelte";

  interface Props {
    link: IssueLink;
    html: string | null;
    enabled: boolean;
    onOpen: (link: IssueLink) => void;
    onUnpin: (link: IssueLink) => void;
  }

  let { link, html, enabled, onOpen, onUnpin }: Props = $props();

  const title = $derived(link.liveTitle || link.title);
</script>

<div
  class="mb-3 overflow-hidden rounded-xl border-[.5px] border-[color-mix(in_oklch,var(--hairline)_60%,transparent)]"
  data-testid="task-pinned-artifact"
>
  <div class="flex items-center gap-2 border-b-[.5px] border-[color-mix(in_oklch,var(--hairline)_60%,transparent)] px-2.5 py-1.5">
    <span class="shrink-0 font-medium uppercase tracking-wide text-muted-foreground opacity-70">Pinned</span>
    <span class="min-w-0 flex-1 truncate font-medium">{title}</span>
    <button
      type="button"
      class="flex h-[22px] shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 font-medium text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground"
      onclick={() => onOpen(link)}
    >
      <PanelRightIcon size={11} />
      Open
    </button>
    <button
      type="button"
      class="flex h-[22px] shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 font-medium text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground"
      onclick={() => onUnpin(link)}
      data-testid="task-pinned-artifact-unpin"
    >
      <PinOffIcon size={11} />
      Unpin
    </button>
  </div>
  <div class="px-2 py-2">
    {#if !enabled}
      <div class="px-1 py-3 text-muted-foreground" role="status">Render paused while this page is hidden.</div>
    {:else if html}
      <ArtifactView artifact={{ kind: "html", html }} skipMotion />
    {:else}
      <ContentSkeleton label="Loading artifact" preview />
    {/if}
  </div>
</div>
