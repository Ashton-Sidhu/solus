<script lang="ts">
  import ClaudeIcon from "../ClaudeIcon.svelte";
  import OpenAIBlossom from "../pickers/OpenAIBlossom.svelte";
  // Inlined so the mark paints with the menu that mounts it; a fetched <img> showed an empty slot until it loaded.
  import antigravityLogo from "./antigravity.png?inline";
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
  <span class="flex shrink-0 items-center">
    <ClaudeIcon {size} />
  </span>
{:else if mark === "codex"}
  <span
    class="flex shrink-0 items-center justify-center {transparent ? '' : 'rounded-full bg-white'}"
    style="width:{plateSize}px;height:{plateSize}px"
  >
    <OpenAIBlossom {size} onWhite={!transparent} />
  </span>
{:else if mark === "antigravity"}
  <span class="flex shrink-0 items-center">
    <img src={antigravityLogo} width={size} height={size} alt="" class="block" />
  </span>
{/if}
