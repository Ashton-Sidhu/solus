<script lang="ts">
  import { Earth as GlobeSimpleIcon } from "@lucide/svelte";
  import type { HostOperatingSystem } from "@solus/contracts/types";
  import AppleLogoIcon from "../ui/AppleLogoIcon.svelte";
  import LinuxLogoIcon from "../ui/LinuxLogoIcon.svelte";
  import WindowsLogoIcon from "../ui/WindowsLogoIcon.svelte";
  import SolusMark from "./SolusMark.svelte";

  interface Props {
    os?: HostOperatingSystem;
    cloud?: boolean;
    size?: number;
    class?: string;
    "aria-label"?: string;
  }

  let {
    os,
    cloud = false,
    size = 15,
    class: className = "",
    "aria-label": ariaLabel,
  }: Props = $props();
</script>

{#if cloud}
  <SolusMark {size} class={className} aria-label={ariaLabel} />
{:else if os === "macos"}
  <AppleLogoIcon
    {size}
    class={className}
    aria-label={ariaLabel}
  />
{:else if os === "windows"}
  <WindowsLogoIcon {size} class={className} aria-label={ariaLabel} />
{:else if os === "linux"}
  <LinuxLogoIcon {size} class={className} aria-label={ariaLabel} />
{:else}
  <GlobeSimpleIcon {size} class={className} aria-label={ariaLabel} />
{/if}
