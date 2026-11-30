<script lang="ts">
  import { operatingSystemLogos } from "@solus/client-core/operating-system-logos";

  interface Props {
    size?: number;
    class?: string;
    "aria-label"?: string;
  }

  let {
    size = 24,
    class: className = "",
    "aria-label": ariaLabel,
  }: Props = $props();
</script>

<!-- Apple brand mark from Simple Icons. Lucide's `Apple` glyph is a generic
     piece of fruit, so it must not identify a macOS host.

     Every call site sets this size to match a Lucide icon beside it, but the two
     libraries fill their 24-unit canvas differently: Simple Icons bleeds the mark
     edge to edge, while Lucide keeps the drawing inside a 20-unit optical box. At
     the same nominal size the apple therefore painted ~20% taller than the folder
     and branch marks next to it, standing above the label's cap height instead of
     sitting on the row. Padding the canvas to 24 × 24/20 restores Lucide's box, so
     `size` means the same thing for both. -->
<svg
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox={operatingSystemLogos.macos.viewBox}
  class={className}
  role={ariaLabel ? "img" : undefined}
  aria-label={ariaLabel}
  aria-hidden={ariaLabel ? undefined : "true"}
  focusable="false"
>
  {#each operatingSystemLogos.macos.parts as part (part.d)}
    <path d={part.d} fill={part.fill} stroke={part.outline ? "currentColor" : undefined} stroke-opacity={part.outline ? 0.45 : undefined} stroke-width={part.outline ? 0.8 : undefined} />
  {/each}
</svg>
