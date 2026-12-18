<script lang="ts">
  import { Eye } from "@lucide/svelte";
  import type { BrowserPage } from "@solus/contracts/browser-types";
  import { MiddleTruncate } from "../ui/middle-truncate";

  interface Props {
    page: BrowserPage;
    notice: string;
    control: import("svelte").Snippet;
  }

  let { page, notice, control }: Props = $props();
</script>

<div
  class="text-workspace-chrome flex min-h-[2.625rem] shrink-0 flex-col justify-center gap-0.5 border-b border-[var(--hairline)] px-3 py-2"
>
  <div class="flex min-w-0 items-center gap-2 text-(--solus-text-primary)">
    <Eye class="size-3.5 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
    <MiddleTruncate value={page.url || page.label} class="min-w-0" />
  </div>
  <div class="flex items-center justify-between gap-2">
    <p role="status" class="text-(--solus-text-tertiary)">{notice}</p>
    {@render control()}
  </div>
</div>
