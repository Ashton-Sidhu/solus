<script lang="ts">
  import { GitBranch as GitBranchIcon } from "@lucide/svelte";
  import * as Popover from "../ui/popover";
  import * as TooltipUI from "../ui/tooltip";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import type { ChangeKind } from "@solus/client-core/change-breakdown";
  import ChangedFilesMenu from "./ChangedFilesMenu.svelte";
  import type { ChangedFileSummary } from "./lib/review-header";

  let {
    branchLabel,
    branchTitle,
    additions,
    deletions,
    files,
    baseLabel,
    scopeLabel,
    onOpenFile,
    selectedKinds = null,
    onSelectKinds,
  }: {
    branchLabel: string;
    branchTitle?: string;
    additions: number;
    deletions: number;
    files: ChangedFileSummary[];
    baseLabel: string;
    scopeLabel: string;
    onOpenFile: (path: string) => void;
    selectedKinds?: ChangeKind[] | null;
    onSelectKinds?: (kinds: ChangeKind[] | null) => void;
  } = $props();

  let open = $state(false);
  let menu = $state<ChangedFilesMenu | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);

  function openFile(path: string) {
    open = false;
    onOpenFile(path);
  }
</script>

<TooltipUI.Root>
  <TooltipUI.Trigger>
    {#snippet child({ props: tooltipProps })}
      <button
        {...tooltipProps}
        bind:this={triggerEl}
        type="button"
        class="no-drag grid max-w-[28rem] shrink cursor-pointer grid-cols-[auto_minmax(0,auto)_auto_auto] @min-[30rem]/band:@max-[38rem]/band:grid-cols-[auto_auto] items-center gap-1.5 border-0 h-7 rounded-full bg-transparent px-2.5 text-workspace-chrome text-foreground transition-colors hover:bg-[var(--wash-1)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:tap-area aria-expanded:bg-[var(--wash-3)]"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${branchLabel}: ${additions} additions, ${deletions} deletions. Show changed files`}
        onclick={() => (open = !open)}
      >
        <GitBranchIcon class="size-4 shrink-0 text-(--solus-text-tertiary) @min-[30rem]/band:@max-[38rem]/band:hidden" strokeWidth={1.5} aria-hidden="true" />
        <span class="flex min-w-0 overflow-hidden @min-[30rem]/band:@max-[38rem]/band:hidden">
          <MiddleTruncate
            value={branchLabel}
            showTitle={false}
            class="text-(--solus-text-primary) @max-[30rem]/band:hidden"
          />
        </span>
        <span class="shrink-0 tabular-nums text-(--solus-diff-added-text-vivid)">+{additions}</span>
        <span class="shrink-0 tabular-nums text-(--solus-diff-removed-text-vivid)">−{deletions}</span>
      </button>
    {/snippet}
  </TooltipUI.Trigger>
  <TooltipUI.Content value={branchTitle ?? branchLabel} />
</TooltipUI.Root>

<Popover.Root bind:open>
  <Popover.Content
    customAnchor={triggerEl}
    side="bottom"
    align="end"
    sideOffset={6}
    collisionPadding={16}
    role="dialog"
    aria-label="Changed files"
    class="menu-surface z-[10002] max-h-(--bits-popover-content-available-height) w-[min(28rem,calc(100vw-2rem))] gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0 lg:text-workspace-chrome"
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      menu?.focusSearch();
    }}
    onInteractOutside={(event) => {
      if (event.target instanceof Node && triggerEl?.contains(event.target)) event.preventDefault();
    }}
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      triggerEl?.focus();
    }}
  >
    <ChangedFilesMenu
      bind:this={menu}
      {files}
      {scopeLabel}
      {baseLabel}
      {selectedKinds}
      {onSelectKinds}
      onOpenFile={openFile}
      onClose={() => (open = false)}
    />
  </Popover.Content>
</Popover.Root>
