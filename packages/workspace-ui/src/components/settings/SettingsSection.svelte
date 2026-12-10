<script lang="ts">
  import type { Snippet } from "svelte";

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
  const hasHeader = $derived(Boolean(label || icon || action || description));
</script>

{#if visible}
  <section class="@container/section">
    <div
      class="flex flex-col gap-3 {hasHeader
        ? '@min-[44rem]/section:grid @min-[44rem]/section:grid-cols-[13rem_minmax(0,1fr)] @min-[44rem]/section:items-start @min-[44rem]/section:gap-x-10'
        : ''}"
    >
      {#if hasHeader}
        <div
          class="flex min-w-0 items-start justify-between gap-4 @min-[44rem]/section:flex-col @min-[44rem]/section:justify-start @min-[44rem]/section:gap-3 @min-[44rem]/section:pt-3.5"
        >
          <div class="flex min-w-0 flex-col gap-1">
            {#if label || icon}
              <h2
                class="flex min-h-6 min-w-0 items-center gap-2 text-[1.09375rem] leading-6 font-semibold tracking-[-0.015em] text-foreground"
              >
                {#if icon}
                  <span class="flex size-4 shrink-0 items-center justify-center">
                    {@render icon()}
                  </span>
                {/if}
                <span class="min-w-0 text-pretty wrap-anywhere">{label}</span>
              </h2>
            {/if}
            {#if description}
              <p class="text-pretty text-[13px] leading-[1.45] text-muted-foreground">{description}</p>
            {/if}
          </div>
          {#if action}
            <div class="flex min-h-6 shrink-0 items-center">{@render action()}</div>
          {/if}
        </div>
      {/if}
      {#if plain}
        <div class="min-w-0">{@render children()}</div>
      {:else}
        <div
          data-settings-sheet
          class="group/sheet flex min-w-0 flex-col text-foreground [&>*+*]:border-t [&>*+*]:border-(--hairline) {hasHeader
            ? 'border-t border-(--hairline-strongest)'
            : ''}"
        >
          {@render children()}
        </div>
      {/if}
    </div>
  </section>
{/if}
