<script lang="ts">
  import { onMount, tick } from "svelte";
  import { IS_WEB, isMac } from "../../lib/keybindings/match";
  import { getOwnerWindow } from "../../lib/owner-window";
  import { onRenderSelectionMenu } from "../artifact/lib/render-citation";
  import * as ContextMenu from "../ui/context-menu";
  import SelectionMenuItems from "./SelectionMenuItems.svelte";
  import { selectedWebUrl } from "./lib/external-link";
  import { isMenuKey, selectionMenuAt, type SelectionMenuPoint } from "./lib/selection-context";

  let { readOnly = false }: { readOnly?: boolean } = $props();

  const ownerWindow = getOwnerWindow();
  let menu = $state.raw<SelectionMenuPoint | null>(null);

  function show(event: MouseEvent | KeyboardEvent) {
    const point = selectionMenuAt(event, !IS_WEB);
    if (!point) return false;
    event.preventDefault();
    menu = point;
    return true;
  }

  function showFromKeyboard(event: KeyboardEvent) {
    if (!isMenuKey(event) || event.defaultPrevented || show(event)) return;
    // Chromium sends no contextmenu event for these keys on a Mac, so the focused row's own menu would not open.
    if (!isMac || !(event.target instanceof Element) || event.target.closest("input, textarea, [contenteditable]")) return;
    const rect = event.target.getBoundingClientRect();
    const handled = !event.target.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientX: rect.left, clientY: rect.bottom,
    }));
    if (handled) event.preventDefault();
  }

  async function close(closing: SelectionMenuPoint) {
    if (menu !== closing) return;
    menu = null;
    await tick();
    const { activeElement, body } = ownerWindow.document;
    if (activeElement && activeElement !== body) return;
    if (closing.previouslyFocused instanceof HTMLElement) closing.previouslyFocused.focus({ preventScroll: true });
  }

  onMount(() => {
    ownerWindow.addEventListener("contextmenu", show);
    ownerWindow.addEventListener("keydown", showFromKeyboard);
    const stopFollowingRenders = onRenderSelectionMenu(ownerWindow, ({ tabId, text, x, y }) => {
      menu = {
        tabId, text, x, y,
        selection: null,
        quote: true,
        url: selectedWebUrl(text),
        link: null,
        transcript: null,
        previouslyFocused: ownerWindow.document.activeElement,
      };
    });
    return () => {
      ownerWindow.removeEventListener("contextmenu", show);
      ownerWindow.removeEventListener("keydown", showFromKeyboard);
      stopFollowingRenders();
    };
  });
</script>

{#if menu}
  {#key menu}
    {@const current = menu}
    <ContextMenu.Root onOpenChange={(open) => { if (!open) void close(current); }}>
      <ContextMenu.PointTrigger x={current.x} y={current.y} />
      <ContextMenu.Content aria-label="Selection actions" class="min-w-48" onCloseAutoFocus={(event) => event.preventDefault()}>
        <SelectionMenuItems context={current} {readOnly} />
      </ContextMenu.Content>
    </ContextMenu.Root>
  {/key}
{/if}
