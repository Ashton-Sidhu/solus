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

<!-- Linux mark: Tux in his colours (`operatingSystemLogos`, shared with mobile).
     Lucide has no Linux logo, so a generic terminal stood in for it. The canvas
     is padded like AppleLogoIcon so `size` matches the Lucide icons beside it. -->
<svg
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox={operatingSystemLogos.linux.viewBox}
  class={className}
  role={ariaLabel ? "img" : undefined}
  aria-label={ariaLabel}
  aria-hidden={ariaLabel ? undefined : "true"}
  focusable="false"
>
  {#each operatingSystemLogos.linux.parts as part (part.d)}
    <path d={part.d} fill={part.fill} stroke={part.outline ? "currentColor" : undefined} stroke-opacity={part.outline ? 0.45 : undefined} stroke-width={part.outline ? 0.8 : undefined} />
  {/each}
</svg>
