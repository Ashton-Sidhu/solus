<script lang="ts">
  /** What the interface font and size settings change, shown as a short
   *  exchange: your message in the transcript's own bubble, the agent's reply
   *  in the transcript prose (so the reply opacity below shows here too), and a
   *  chrome-rung meta line. Nothing is set here — the sample inherits the root
   *  face, tracking, features, and scale exactly as every panel does. */
  import { INTERFACE_PREVIEW } from "./lib/font-preview-samples";
</script>

<div
  class="flex flex-col gap-3 rounded-lg border border-border bg-background px-4 py-3.5 select-text"
  aria-label="Interface font preview"
>
  <div class="flex justify-end">
    <div
      class="prose prose-user max-w-[85%] rounded-2xl bg-[color-mix(in_oklch,var(--foreground)_5%,transparent)] px-3 py-2.5 dark:bg-[color-mix(in_oklch,var(--foreground)_2%,transparent)]"
    >
      <p>{INTERFACE_PREVIEW.prompt}</p>
    </div>
  </div>
  <div class="prose prose-transcript-main">
    <p>{INTERFACE_PREVIEW.reply}</p>
  </div>
  <p class="text-workspace-chrome text-(--solus-text-tertiary)">
    {INTERFACE_PREVIEW.meta}
  </p>
</div>
