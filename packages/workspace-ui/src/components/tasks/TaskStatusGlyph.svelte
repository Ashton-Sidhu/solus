<script lang="ts">
  import type { IssueStatusCategory } from "@solus/contracts/task-sources";
  import { CATEGORY_META } from "./lib/tasks-api";

  interface Props {
    category: IssueStatusCategory;
    size?: number;
  }
  let { category, size = 12 }: Props = $props();

  const FILL = {
    open: "",
    active: "M6 6L6 2.2A3.8 3.8 0 0 1 6 9.8Z",
    done: "M6 2.2A3.8 3.8 0 1 1 5.99 2.2Z",
  } satisfies Record<IssueStatusCategory, string>;

  const color = $derived(
    category === "open"
      ? "var(--muted-foreground)"
      : `color-mix(in oklch, var(${CATEGORY_META[category].token}) 70%, var(--foreground))`,
  );
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 12 12"
  class="shrink-0"
  style:color={color}
  aria-hidden="true"
>
  <circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".8" />
  {#if FILL[category]}
    <path d={FILL[category]} fill="currentColor" />
  {/if}
</svg>
