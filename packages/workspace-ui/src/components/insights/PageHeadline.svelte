<script lang="ts">
  let { title, detail = null }: { title: string; detail?: string | null } = $props();
</script>

<h2 class="text-[1.625rem] leading-[1.3] font-medium tracking-[-0.022em] text-balance tabular-nums @max-[44rem]:text-[1.25rem]">
  {title}
  {#if detail}<span class="block text-muted-foreground">{detail}</span>{/if}
</h2>
