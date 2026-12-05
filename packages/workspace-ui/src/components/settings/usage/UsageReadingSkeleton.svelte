<script lang="ts">
  import type { UsageReadingLayout } from "@solus/client-core/usage-limits";
  import { Skeleton } from "../../ui/skeleton";

  interface Props {
    layout: UsageReadingLayout;
    index: number;
  }

  let { layout, index }: Props = $props();

  const ROWS = [0, 1];

  function delay(row: number): string {
    return `animation-delay:${(index * 4 + row) * 90}ms`;
  }
</script>

{#if layout === "model-groups"}
  <div aria-hidden="true" class="grid grid-cols-1 gap-6 @min-[40rem]/pane:grid-cols-2 @min-[40rem]/pane:gap-0">
    {#each ROWS as column (column)}
      <div
        class={column === 1
          ? "@min-[40rem]/pane:border-l @min-[40rem]/pane:border-border/60 @min-[40rem]/pane:pl-7"
          : "@min-[40rem]/pane:pr-7"}
      >
        <div class="flex min-w-0 flex-col gap-3">
          <div class="flex h-5 items-center">
            <Skeleton class="h-3 w-20 rounded" style={delay(column * 2)} />
          </div>
          {#each ROWS as row (row)}
            <div class="flex min-w-0 flex-col gap-1">
              <div class="flex h-4 items-center justify-between gap-2">
                <Skeleton class="h-2.5 w-14 rounded opacity-60" style={delay(column * 2 + row)} />
                <Skeleton class="h-2.5 w-20 rounded opacity-45" style={delay(column * 2 + row)} />
              </div>
              <div class="flex h-3.5 items-center">
                <Skeleton class="h-2 w-full rounded-full" style={delay(column * 2 + row)} />
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/each}
  </div>
{:else}
  <div aria-hidden="true" class="flex flex-col gap-5">
    {#each ROWS as row (row)}
      <div class="flex flex-col gap-3 @min-[36rem]/pane:flex-row @min-[36rem]/pane:items-center @min-[36rem]/pane:gap-7">
        <div class="flex shrink-0 flex-col gap-0.5 @min-[36rem]/pane:w-37">
          <div class="flex h-4 items-center">
            <Skeleton class="h-2.5 w-16 rounded opacity-60" style={delay(row)} />
          </div>
          <div class="flex h-8.5 items-center gap-1.5">
            <Skeleton class="h-6.5 w-16 rounded-md" style={delay(row)} />
            <Skeleton class="h-2.5 w-6 rounded opacity-45" style={delay(row)} />
          </div>
          <div class="flex h-4 items-center">
            <Skeleton class="h-2.5 w-20 rounded opacity-45" style={delay(row)} />
          </div>
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <div class="flex h-4.5 items-center">
            <Skeleton class="h-2.5 w-full rounded-full" style={delay(row)} />
          </div>
          <div class="flex h-4 items-center justify-between gap-3">
            <Skeleton class="h-2.5 w-36 rounded opacity-45" style={delay(row)} />
            <Skeleton class="h-2.5 w-24 rounded opacity-45" style={delay(row)} />
          </div>
        </div>
      </div>
    {/each}
  </div>
{/if}
