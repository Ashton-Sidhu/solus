<script lang="ts">
  import type { Play } from "@lucide/svelte";
  import { Button } from "../button";
  import { cn } from "../../../lib/tw";

  interface Props {
    label: string;
    icon: typeof Play;
    iconClass?: string;
    pressed?: boolean;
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
