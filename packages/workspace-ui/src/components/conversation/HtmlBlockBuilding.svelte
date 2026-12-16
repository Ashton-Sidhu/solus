<script lang="ts">
  import { sourceTail } from "./lib/html-block";

  let { source }: { source: string } = $props();

  const tail = $derived(sourceTail(source));
</script>

<div
  class="relative h-full w-full overflow-hidden rounded-lg border border-border/40 bg-(--solus-container-bg)"
  role="status"
  aria-label="Building preview"
  data-testid="html-block-building"
>
  <div
    aria-hidden="true"
    class="absolute inset-0 flex flex-col justify-end overflow-hidden px-3.5 pb-3 [mask-image:linear-gradient(to_bottom,transparent,black_70%)]"
  >
    <div class="shrink-0 select-none whitespace-pre-wrap font-mono text-[11px] leading-[1.55] text-(--solus-text-tertiary) [overflow-wrap:anywhere]">{tail}</div>
  </div>
  <span class="absolute left-3.5 top-3 text-chrome-dense text-(--solus-text-secondary)">Building preview</span>
</div>
