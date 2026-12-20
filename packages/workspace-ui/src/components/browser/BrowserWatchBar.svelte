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
  class="text-workspace-chrome @container/toolbar flex h-[2.625rem] shrink-0 items-center gap-2 border-b border-[var(--hairline)] pr-2 pl-3"
>
  <Eye class="size-3.5 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
  <MiddleTruncate value={page.url || page.label} class="min-w-0 flex-1 text-(--solus-text-primary)" />
  <p
    role="status"
    title={notice}
    class="min-w-0 max-w-1/2 shrink-0 truncate text-(--solus-text-tertiary) @max-[30rem]/toolbar:sr-only"
  >
    {notice}
  </p>
  {@render control()}
</div>
