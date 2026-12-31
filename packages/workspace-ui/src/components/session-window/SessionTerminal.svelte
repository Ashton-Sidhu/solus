<script lang="ts">
  import { untrack } from "svelte";
  import { Minus, X } from "@lucide/svelte";
  import type { Place } from "@solus/contracts/types";
  import { getSettingsContext, hosts, serversStore } from "../../contexts";
  import type { WindowPanes } from "../../contexts/workspace/session-windows/window-panes.svelte";
  import { effectiveCombo } from "../../lib/keybindings/editing";
  import { eventMatches } from "../../lib/keybindings/match";
  import type { BindingId } from "../../lib/keybindings/manifest";
  import { getKeybindingsContext } from "../../lib/keybindings/dispatcher.svelte";
  import { Button } from "../ui/button";
  import { openTerminal } from "./lib/interactive-terminal";

  let { panes, place, visible }: { panes: WindowPanes; place: Place; visible: boolean } = $props();
  const settings = getSettingsContext();
  const keys = getKeybindingsContext();
  const shortcuts: BindingId[] = [
    "global.focus-input", "global.toggle-files", "global.toggle-diff-panel", "global.toggle-session-window",
    "global.close-tab", "orb.open-terminal", "global.git-open-terminal", "global.working-tree-diff",
    "global.toggle-browser", "global.browser-address", "global.browser-reload",
    "global.browser-zoom-in", "global.browser-zoom-out", "global.browser-zoom-reset",
    "global.cycle-theme", "global.theme-picker", "global.theme-editor",
    "global.zoom-in", "global.zoom-out", "global.zoom-reset",
  ];
  const host = $derived(hosts.get(place.serverId));
  const ready = $derived(serversStore.readinessFor(place.serverId).readiness === "ready");
  let element: HTMLDivElement;
  let message = $state("Connecting…");
  let ended = $state(false);
  let attempt = $state(0);
  let terminal = $state.raw<ReturnType<typeof openTerminal>>();

  $effect(() => {
    void attempt;
    message = "Connecting…";
    ended = false;
    if (!untrack(() => ready)) {
      message = "Host disconnected";
      ended = true;
      return;
    }
    const connection = openTerminal(element, untrack(() => place), (event) => {
      const action = shortcuts.find((id) => {
        const combo = effectiveCombo(id, keys.overrides);
        return combo && eventMatches(event, combo);
      });
      if (!action) return false;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) keys.runAction(action);
      return true;
    }, (text, stopped) => {
      message = text;
      ended = stopped;
    });
    terminal = connection;
    return () => connection.dispose();
  });
  $effect(() => {
    if (ready || !terminal || ended) return;
    terminal.disconnect();
    message = "Host disconnected";
    ended = true;
  });
  $effect(() => {
    void settings.isDark;
    terminal?.theme();
  });
  $effect(() => {
    void panes.focusEpoch;
    if (visible && panes.focus === "terminal") terminal?.focus();
  });
</script>

<div class="flex h-full min-h-0 flex-col border-t border-(--solus-container-border)">
  <div class="flex h-9 shrink-0 items-center gap-2 px-3 text-workspace-chrome">
    <span class="font-medium">Terminal</span>
    <span class="min-w-0 flex-1 truncate text-(--solus-text-secondary)" title={place.path}>{host.name ?? place.serverId} · {place.path}</span>
    <Button variant="ghost" size="icon-sm" aria-label="Hide terminal" title="Hide terminal" onclick={() => panes.hideTerminal()}><Minus /></Button>
    <Button variant="ghost" size="icon-sm" aria-label="End terminal" title="End terminal" onclick={() => { panes.terminalOpen = false; panes.hideTerminal(); }}><X /></Button>
  </div>
  {#if message}
    <div role="status" class="flex items-center gap-2 px-3 pb-1 text-workspace-chrome">
      <span class="min-w-0 truncate" title={message}>{message}</span>
      {#if ended}<Button disabled={!ready} variant="outline" size="sm" onclick={() => { panes.select("terminal"); attempt++; }}>Restart</Button>{/if}
    </div>
  {/if}
  <div class="min-h-0 flex-1 bg-(--solus-container-bg) px-3 py-2">
    <div bind:this={element} class="h-full bg-(--solus-container-bg) text-(--solus-terminal-fg)"></div>
  </div>
</div>
