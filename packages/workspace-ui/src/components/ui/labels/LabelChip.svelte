<script lang="ts">
  import { cn } from "../../../lib/utils";
  import { labelTint } from "./label-color";

  let {
    label,
    color,
    class: className,
  }: {
    label: string;
    color?: string;
    class?: string;
  } = $props();
</script>

<span
  class={cn(
    "inline-flex h-[18px] max-w-full items-center rounded-full bg-[color-mix(in_oklch,var(--label-color)_22%,var(--background))] px-1.5 text-xs font-medium text-[color-mix(in_oklch,var(--label-color)_62%,var(--foreground))]",
    className,
  )}
  style="--label-color: {labelTint(color)}"
  title={label}
>
  <span class="truncate">{label}</span>
</span>
