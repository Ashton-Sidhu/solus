<script lang="ts">
  import type { Play } from "@lucide/svelte";
  import { Button } from "../button";
  import { cn } from "../../../lib/tw";

  /** One icon button on the floating bar. The label is its tooltip too, and
   *  names the key that does the same. */
  interface Props {
    label: string;
    icon: typeof Play;
    iconClass?: string;
    /** A toggle that is on. */
    pressed?: boolean;
    /** The width rung below which the bar drops this control. */
    class?: string;
    onclick: () => void;
  }

  let { label, icon: Icon, iconClass, pressed, class: className, onclick }: Props = $props();
</script>

<Button
  variant="ghost"
  size="icon-sm"
  aria-label={label}
  aria-pressed={pressed}
  title={label}
  class={cn(
    "shrink-0 text-white hover:bg-white/15 hover:text-white dark:hover:bg-white/15 pointer-coarse:tap-area",
    pressed && "bg-white/20 dark:bg-white/20",
    className,
  )}
  {onclick}
>
  <Icon size={16} class={iconClass} />
</Button>
