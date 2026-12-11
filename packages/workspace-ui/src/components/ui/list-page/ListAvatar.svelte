<script lang="ts">
  import solusIcon from "../../../../../../resources/icon.iconset/icon_32x32@2x.png";
  import { avatarTint, type ListPerson } from "./list-page";

  interface Props {
    person: ListPerson;
    size?: 19 | 20 | 22;
  }
  let { person, size = 20 }: Props = $props();

  const tint = $derived(avatarTint(person.id));
  const initialsSize = $derived(Math.round(size * 0.45));
</script>

<span
  class="relative flex shrink-0 items-center justify-center font-medium {person.fallback ===
 'solus'
 ? ''
 : 'rounded-full shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_10%,transparent)_inset]'}"
  style="width: {size}px; height: {size}px; font-size: {initialsSize}px; {person.fallback === 'solus'
    ? ''
    : `background: color-mix(in oklch, var(${tint}) 22%, transparent); color: color-mix(in oklch, var(${tint}) 72%, var(--foreground))`}"
  title={person.name ?? person.id}
>
  {#if person.fallback === "solus"}
    <img src={solusIcon} alt="" class="size-[133%] shrink-0 object-contain" />
  {:else}
    <span class="leading-none [text-box:trim-both_cap_alphabetic]">{person.initials}</span>
    {#if person.avatarUrl}
      <img
        src={person.avatarUrl}
        alt=""
        class="absolute size-full rounded-full object-cover shadow-[0_0_0_1px_rgba(0,0,0,0.1)_inset] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.1)_inset]"
        onerror={({ currentTarget }) => {
          if (currentTarget instanceof HTMLImageElement) currentTarget.style.display = "none";
        }}
      />
    {/if}
  {/if}
</span>
