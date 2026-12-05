<script lang="ts">
  import { notificationsStore } from "../../contexts/notifications/notifications.store.svelte";

  let regions = $state(["", ""]);

  $effect(() => {
    const { text, count } = notificationsStore.spoken;
    if (count === 0) return;
    regions = count % 2 === 0 ? [text, ""] : ["", text];
    const timer = setTimeout(() => (regions = ["", ""]), 7000);
    return () => clearTimeout(timer);
  });
</script>

<div class="sr-only" aria-live="polite">{regions[0]}</div>
<div class="sr-only" aria-live="polite">{regions[1]}</div>
