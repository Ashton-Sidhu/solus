<script lang="ts">
  import ClaudeIcon from "../ClaudeIcon.svelte";
  import OpenAIBlossom from "../pickers/OpenAIBlossom.svelte";
  import antigravityLogo from "./antigravity.png";
  import type { ProviderMarkId } from "../insights/lib/provider";

  interface Props {
    mark: ProviderMarkId;
    size?: number;
    transparent?: boolean;
  }

  let { mark, size = 12, transparent = false }: Props = $props();

  const plateSize = $derived(Math.round(size * (20 / 13)));
</script>

{#if mark === "claude"}
  <span class="flex shrink-0 items-center text-(--brand-claude)">
    <ClaudeIcon {size} />
  </span>
{:else if mark === "codex"}
  <span
    class="flex shrink-0 items-center justify-center {transparent
      ? 'text-(--solus-text-secondary)'
      : 'rounded-full bg-white'}"
    style="width:{plateSize}px;height:{plateSize}px"
  >
    <OpenAIBlossom {size} fill={transparent ? "currentColor" : "black"} />
  </span>
{:else if mark === "antigravity"}
  <span class="flex shrink-0 items-center">
    <img src={antigravityLogo} width={size} height={size} alt="" class="block" />
  </span>
{/if}
