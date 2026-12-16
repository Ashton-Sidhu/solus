<script lang="ts">
  import { fade } from "svelte/transition";
  import {
    MessageCircleQuestionMark as InputIcon,
    CircleUserRound as ActionIcon,
    ShieldAlert as ApprovalIcon,
    Clock as ClockIcon,
    FileText as FileTextIcon,
    CircleX as XCircleIcon,
    CircleCheck as CheckCircleIcon,
  } from "@lucide/svelte";
  import { formatResetClock } from "../../lib/sessionUtils";
  import { glyphWord, isGlyphStatus, type GlyphStatus, type SidebarStatus } from "./lib/sidebar-rows";

  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  interface Props {
    status: SidebarStatus | GlyphStatus;
    label: string;
    size?: number;
    showsWord?: boolean;
    limitResetsAt?: number | null;
  }
  let { status, label, size = 16, showsWord = true, limitResetsAt = null }: Props = $props();

  const color = $derived(
    status === "error"
      ? "var(--destructive)"
      : status === "limit"
        ? "var(--warning)"
        : status === "finished"
          ? "var(--solus-status-complete)"
          : status === "question"
            ? "var(--solus-accent)"
            : "var(--primary)",
  );

  const Glyph = $derived(
    status === "action"
      ? ActionIcon
      : status === "question"
        ? InputIcon
        : status === "approval"
          ? ApprovalIcon
          : status === "plan"
            ? FileTextIcon
            : status === "error"
              ? XCircleIcon
              : status === "finished"
                ? CheckCircleIcon
                : ClockIcon,
  );
  const word = $derived(showsWord && isGlyphStatus(status) ? glyphWord(status) : null);
  const resetClock = $derived(
    word && status === "limit" && limitResetsAt ? formatResetClock(limitResetsAt) : null,
  );
</script>

{#if isGlyphStatus(status)}
  <span
    class="flex shrink-0 items-center gap-1"
    style:color
    role="img"
    aria-label={label}
  >
    {#key status}
      <span
        class="flex items-center gap-1"
        in:fade={{ duration: reduceMotion ? 0 : 120 }}
      >
        <Glyph {size} strokeWidth={2.25} />
        {#if word}
          <span class="text-xs leading-none font-semibold whitespace-nowrap @max-[18rem]:hidden" aria-hidden="true">{word}</span>
        {/if}
        {#if resetClock}
          <span class="text-xs leading-none font-normal whitespace-nowrap tabular-nums text-muted-foreground @max-[18rem]:hidden" aria-hidden="true">{resetClock}</span>
        {/if}
      </span>
    {/key}
  </span>
{/if}
