<script lang="ts">
  /**
   * One host in step 1 (one-page-onboarding decision 5): a radio, the host's
   * operating system mark, its name and one line, and its state as one icon,
   * never a dot or a word. The whole row is the control; arrow keys move between
   * the rows of the list (`radioArrowKey`), and only the chosen one takes Tab.
   */
  import type { HostOperatingSystem } from "@solus/contracts/types";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import HostStateIcon from "../fleet/HostStateIcon.svelte";

  interface Props {
    name: string;
    detail: string;
    os?: HostOperatingSystem;
    isCloud: boolean;
    state: "online" | "starting" | "stopped" | "unreachable";
    isChosen: boolean;
    isTabbable?: boolean;
    onchoose: () => void;
  }

  let { name, detail, os, isCloud, state, isChosen, isTabbable = isChosen, onchoose }: Props = $props();
</script>

<button
  type="button"
  role="radio"
  aria-checked={isChosen}
  tabindex={isTabbable ? 0 : -1}
  class="group/choice flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-md py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  onclick={onchoose}
>
  <span
    class="flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] group-hover/choice:border-(--solus-text-secondary)"
    class:border-(--solus-text-primary)={isChosen}
    class:border-border={!isChosen}
    aria-hidden="true"
  >
    {#if isChosen}<span class="size-2 rounded-full bg-(--solus-text-primary)"></span>{/if}
  </span>
  <span class="flex w-5 shrink-0 justify-center text-(--solus-text-secondary)"><HostOperatingSystemIcon {os} cloud={isCloud} size={16} /></span>
  <span class="flex min-w-0 flex-1 flex-col gap-px">
    <span class="truncate text-[14px] leading-5 font-medium text-(--solus-text-primary)">{name}</span>
    <span class="truncate text-[12px] leading-4 text-(--solus-text-tertiary)">{detail}</span>
  </span>
  <span class="flex w-10 shrink-0 justify-end"><HostStateIcon {state} size={16} /></span>
</button>
