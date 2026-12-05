<script lang="ts">
  import type { Snippet } from "svelte";
  import { RowCard } from "../ui/row-card";

  interface Props {
    label?: string;
    description?: string;
    visible?: boolean;
    icon?: Snippet;
    action?: Snippet;
    plain?: boolean;
    children: Snippet;
  }

  let { label, description, visible = true, icon, action, plain = false, children }: Props = $props();
</script>

{#if visible}
  <section class="flex flex-col gap-3">
    {#if label || icon || action}
      <div class="flex min-h-7 items-start justify-between gap-4">
        <h2
          class="flex min-h-7 min-w-0 items-center gap-2 text-base font-semibold tracking-[-0.01em] text-foreground"
        >
          {#if icon}
            <span class="flex size-3.5 shrink-0 items-center justify-center">
              {@render icon()}
            </span>
          {/if}
          <span class="truncate">{label}</span>
        </h2>
        {#if action}
          <div class="flex min-h-7 shrink-0 items-center justify-end">{@render action?.()}</div>
        {/if}
      </div>
    {/if}
    {#if description}
      <p class="-mt-1.5 max-w-xl text-pretty text-[13px] leading-[1.45] text-muted-foreground">{description}</p>
    {/if}
    {#if plain}
      {@render children()}
    {:else}
      <RowCard>
        {@render children()}
      </RowCard>
    {/if}
    <div
      aria-hidden="true"
      class="mx-auto mt-4 -mb-3 h-px w-9/10 shrink-0 bg-border/60 [section:last-of-type>&]:hidden"
    ></div>
  </section>
{/if}
