<script lang="ts">
  import type { LucideProps } from "@lucide/svelte";

  let {
    path,
    size = 24,
    class: className = "",
    color: _color,
    strokeWidth: _strokeWidth,
    absoluteStrokeWidth: _absoluteStrokeWidth,
    nonScalingStroke: _nonScalingStroke,
    children: _children,
    ...rest
  }: LucideProps & { path: string } = $props();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox="-1.6 -1.6 19.2 19.2"
  fill="currentColor"
  class={className}
  focusable="false"
  {...rest}
>
  <path d={path} />
</svg>
