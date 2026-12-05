<script lang="ts">
  interface Props {
    text: string;
    lang?: string;
  }
  let { text }: Props = $props();
</script>

<pre
  class="mt-2.5 mb-0 px-3 py-2.5 rounded-lg overflow-auto max-h-[15.9375rem] font-mono text-transcript-card leading-[1.7] whitespace-pre bg-[color-mix(in_oklch,var(--foreground)_3.5%,transparent)] shadow-[inset_0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_9%,transparent)]"><code
    >{text}</code
  ></pre>
