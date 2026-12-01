<script lang="ts">
  import { memberInitial, memberTone } from "../lib/organization-insights";

  /** A member's initial in a round chip, in the color their user id gives them on every row. */
  interface Props {
    userId: string | null;
    label: string;
    /** 20px in the table, 18px in the sheet and the trace page. */
    small?: boolean;
  }

  let { userId, label, small = false }: Props = $props();
  const tone = $derived(memberTone(userId));
</script>

<span
  class={[
    "flex shrink-0 items-center justify-center rounded-full font-semibold leading-3",
    small ? "size-4.5 text-[9px]" : "size-5 text-[10px]",
    tone === "accent" && "bg-(--solus-accent-soft) text-(--solus-accent)",
    tone === "live" && "bg-(--solus-status-live-bg) text-(--solus-status-live)",
    tone === "amber" && "bg-[color-mix(in_oklch,var(--solus-art-2)_14%,transparent)] text-(--solus-art-2)",
    tone === "neutral" && "bg-(--wash-3) text-(--solus-text-secondary)",
  ]}
  aria-hidden="true">{memberInitial(label)}</span
>
