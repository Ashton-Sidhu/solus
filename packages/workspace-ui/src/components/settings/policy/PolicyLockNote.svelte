<script lang="ts">
  import { Lock } from "@lucide/svelte";
  import OpenPolicyLink from "./OpenPolicyLink.svelte";

  let { message, class: className = "" }: { message: string; class?: string } = $props();
</script>

<p class="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 text-pretty text-[13px] leading-[1.45] text-(--solus-text-secondary) {className}">
  <Lock class="size-3.5 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
  <span class="min-w-0">{message}</span>
  <span class="ml-1.5"><OpenPolicyLink /></span>
</p>
