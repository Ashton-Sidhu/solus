<script lang="ts">
  import type { Snippet } from 'svelte';

  type AlertType = "note" | "info" | "tip" | "important" | "warning" | "caution" | "error";

  interface Props {
    content: Snippet;
    alertType: AlertType;
  }

  let { alertType, content }: Props = $props();

  const titles = {
    note: "Note",
    info: "Info",
    tip: "Tip",
    important: "Important",
    warning: "Warning",
    caution: "Caution",
    error: "Error",
  } satisfies Record<AlertType, string>;
</script>

<div class="prose-callout" data-kind={alertType} role="note" dir="auto">
  <bdi class="prose-callout-label">{titles[alertType]}</bdi>
  <div class="prose-callout-body">
    {@render content()}
  </div>
</div>
