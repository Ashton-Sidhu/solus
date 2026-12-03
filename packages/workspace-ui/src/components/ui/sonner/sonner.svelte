<script lang="ts">
  import CircleCheckIcon from "@lucide/svelte/icons/circle-check";
  import InfoIcon from "@lucide/svelte/icons/info";
  import Loader2Icon from "@lucide/svelte/icons/loader-2";
  import CircleXIcon from "@lucide/svelte/icons/circle-x";
  import TriangleAlertIcon from "@lucide/svelte/icons/triangle-alert";
  import {
    Toaster as Sonner,
    type ToasterProps as SonnerProps,
  } from "svelte-sonner";
  import ToastMessageDialog from "./toast-message-dialog.svelte";
  import { Portal } from "bits-ui";
  import { toastSurface } from "./toast-surface.svelte";
  let { ...restProps }: SonnerProps = $props();
</script>

<!-- Every shell mounts the Toaster, so the dialog for a long toast message lives
     beside it (hostless and pairing pages included). -->
<ToastMessageDialog />

<Portal to={toastSurface.target ?? document.body}>
<Sonner
  theme="system"
  class="toaster group no-drag"
  style="--normal-bg: var(--color-popover); --normal-text: var(--color-popover-foreground); --normal-border: var(--color-border);"
  {...restProps}
>
  {#snippet loadingIcon()}
    <Loader2Icon class="size-4 animate-spin" />
  {/snippet}
  {#snippet successIcon()}
    <!-- Same green a completed run wears elsewhere, in both themes. -->
    <CircleCheckIcon class="size-4 text-(--solus-status-complete)" />
  {/snippet}
  {#snippet errorIcon()}
    <!-- Circle to match the success mark, in the same red an error wears
         elsewhere; the stock icon inherited body text and read as neutral. -->
    <CircleXIcon class="size-4 text-(--solus-status-error)" />
  {/snippet}
  {#snippet infoIcon()}
    <InfoIcon class="size-4" />
  {/snippet}
  {#snippet warningIcon()}
    <TriangleAlertIcon class="size-4" />
  {/snippet}
</Sonner>
</Portal>

<style>
  /* Dialog scroll locks disable pointer events on the body. Toast actions must
     stay usable, including while a modal is open. */
  :global(.toaster [data-sonner-toast]) {
    pointer-events: auto;
  }

  /* Sonner's action buttons never shrink, so a long message beside them
     squeezes to one word per line and then breaks mid-word. Give the content
     the leftover row width instead: text wraps at word boundaries while the
     icon and buttons keep Sonner's stock single-row shadcn layout.

     A backend error can contain a full command and hundreds of paths, so the
     content also carries the height cap that keeps the card inside the
     viewport; the description below truncates until the reader opens it, and
     the Copy action still exposes the complete message. The cap sits here and not on the card,
     because the card must not clip its own overhanging close button. */
  :global(.toaster [data-sonner-toast][data-styled="true"] [data-content]) {
    flex: 1 1 0%;
    min-width: 0;
    min-height: 0;
    overflow-wrap: break-word;
    max-height: calc(100dvh - 4rem);
    overflow: hidden;
  }

  /* Sonner's 16px padding leaves a tall card for one or two lines of text. */
  :global(.toaster [data-sonner-toast][data-styled="true"]) {
    padding: 12px 14px;
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-title]) {
    text-wrap: balance;
  }

  /* Sonner puts the buttons on the same row as the text, and they never
     shrink, so the text gets one narrow column. Give the text the full first
     line and put the buttons in a footer under it, aligned to the right. The
     content basis leaves 40px: room for the icon with Sonner's margins and the
     gap (23px), but less than any button, so the buttons wrap to the next
     line. */
  :global(.toaster [data-sonner-toast][data-styled="true"]:has(> [data-button])) {
    flex-wrap: wrap;
    align-items: flex-start;
    row-gap: 6px;
    padding-bottom: 10px;
  }

  :global(.toaster [data-sonner-toast][data-styled="true"]:has(> [data-button]) [data-icon]) {
    margin-top: 2px;
  }

  :global(.toaster [data-sonner-toast][data-styled="true"]:has(> [data-button]) [data-content]) {
    flex: 1 1 calc(100% - 40px);
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-content] + [data-button]) {
    margin-left: auto;
  }

  /* Sonner gives every button an automatic start margin, which on the footer
     line splits the free space between them; only the first one takes it. */
  :global(.toaster [data-sonner-toast][data-styled="true"] [data-button]) {
    margin-inline: 0;
    height: 26px;
    padding-inline: 10px;
    border-radius: 6px;
  }

  /* The second action (often Copy) is secondary: no fill until hover. */
  :global(.toaster [data-sonner-toast][data-styled="true"] [data-button][data-cancel]) {
    background: transparent;
    color: var(--color-muted-foreground);
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-button][data-cancel]:hover) {
    background: var(--color-accent);
    color: var(--color-popover-foreground);
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-description]) {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The reader opened the description (toast-detail.svelte): show it all, with
     its own line breaks, and scroll inside it past a third of the window. */
  :global(.toaster [data-sonner-toast].solus-toast-expanded [data-description]) {
    max-height: 33dvh;
    overflow-y: auto;
    overscroll-behavior: contain;
    white-space: pre-wrap;
  }

  /* Sonner only spins its loader on "loading" toasts, and those lose the close
     button, so a running Solus operation draws its own spinner in the icon
     gutter. Sonner already owns the toast's ::before and ::after. */
  :global(.toaster [data-sonner-toast].solus-toast-progress) {
    padding-left: 2.5rem;
  }

  :global(.toaster [data-sonner-toast].solus-toast-progress [data-content]::before) {
    content: "";
    position: absolute;
    left: 14px;
    top: 0;
    bottom: 0;
    margin-block: auto;
    height: 1rem;
    width: 1rem;
    border: 2px solid var(--color-border);
    border-top-color: var(--color-muted-foreground);
    border-radius: 9999px;
    animation: solus-toast-spin 0.7s linear infinite;
  }

  @keyframes solus-toast-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.toaster [data-sonner-toast].solus-toast-progress [data-content]::before) {
      animation: none;
    }
  }

  /* Keep the full hit area on the button itself, including the part outside
     the card. */
  :global(.toaster [data-sonner-toast][data-styled="true"] [data-close-button]) {
    --close-size: 20px;
    --close-padding: 8px;
    left: unset;
    top: calc(-0.35 * var(--close-size) - var(--close-padding));
    right: calc(-0.35 * var(--close-size) - var(--close-padding));
    width: calc(var(--close-size) + 2 * var(--close-padding));
    height: calc(var(--close-size) + 2 * var(--close-padding));
    transform: none;
    background: transparent;
    border: 0;
    color: var(--color-muted-foreground);
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-close-button]::before) {
    content: "";
    position: absolute;
    inset: var(--close-padding);
    background: var(--color-popover);
    border: 1px solid var(--color-border);
    border-radius: 9999px;
    pointer-events: none;
    z-index: -1;
  }

  /* Keep pointer capture on the button, including clicks on the SVG strokes. */
  :global(.toaster [data-sonner-toast][data-styled="true"] [data-close-button] svg) {
    pointer-events: none;
  }

  @media (pointer: coarse) {
    :global(.toaster [data-sonner-toast][data-styled="true"] [data-close-button]) {
      --close-padding: 12px;
    }
  }

  :global(.toaster [data-sonner-toast][data-styled="true"]:hover [data-close-button]:hover) {
    background: transparent;
    color: var(--color-popover-foreground);
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-close-button]:hover::before) {
    background: var(--color-accent);
  }
</style>
