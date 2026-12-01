<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import { cn } from "../../lib/tw";

  /**
   * The one pill of the Insights page: the scope, the filters, Group by session,
   * and Columns. A menu trigger passes its own props through (`{...props}`), so
   * the open state lights the pill as hover does. `pressed` is a toggle that is
   * on. `class` only adds a width limit or a narrow-pane rung, never a look.
   */
  interface Props extends HTMLButtonAttributes {
    pressed?: boolean;
    children: Snippet;
  }

  let { pressed = false, class: className, children, ...rest }: Props = $props();
</script>

<button
  type="button"
  {...rest}
  data-insights-pill
  class={cn(
    "flex h-6.5 min-w-0 shrink-0 cursor-pointer items-center gap-2 overflow-hidden rounded-full pr-2.5 pl-3 text-insights-chrome text-foreground outline-none shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_2px_10px_color-mix(in_oklch,var(--foreground)_7%,transparent)] transition-[background-color,scale] hover:bg-[var(--wash-1)] focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96] data-[state=open]:bg-[var(--wash-1)] pointer-coarse:tap-area",
    pressed ? "bg-[var(--wash-3)] hover:bg-[var(--wash-3)]" : "bg-background",
    className,
  )}
>
  {@render children()}
</button>
