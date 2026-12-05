<script lang="ts">
  import Icon from "@iconify/svelte";
  import { Code as CodeIcon, SquareTerminal as TerminalWindowIcon } from "@lucide/svelte";
  import { ensureIconCollections } from "../../lib/iconify";
  import { APP_ICONS } from "./lib/app-icon-assets";
  import { appLogoFor } from "./lib/app-logos";
  import type { EditorId, TerminalAppId } from "@solus/contracts/types";

  interface Props {
    id: EditorId | TerminalAppId | null;
    name?: string;
    kind: "editor" | "terminal";
    size?: number;
  }

  let { id, name, kind, size = 14 }: Props = $props();

  ensureIconCollections();

  const appIcon = $derived(id ? APP_ICONS.get(id) : undefined);
  const logo = $derived(appLogoFor(id, name));
</script>

{#if appIcon}
  <img
    src={appIcon}
    alt=""
    class="shrink-0 rounded-[3px]"
    style="width:{size}px;height:{size}px"
  />
{:else if logo}
  <Icon icon={logo} width={size} height={size} />
{:else if kind === "editor"}
  <CodeIcon {size} class="text-(--solus-text-tertiary)" />
{:else}
  <TerminalWindowIcon {size} class="text-(--solus-text-tertiary)" />
{/if}
