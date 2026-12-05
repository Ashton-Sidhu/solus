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
    <CircleCheckIcon class="size-4 text-(--solus-status-complete)" />
  {/snippet}
  {#snippet errorIcon()}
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
  :global(.toaster [data-sonner-toast]) {
    pointer-events: auto;
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-content]) {
    flex: 1 1 0%;
    min-width: 0;
    min-height: 0;
    overflow-wrap: break-word;
    max-height: calc(100dvh - 4rem);
    overflow: hidden;
  }

  :global(.toaster [data-sonner-toast][data-styled="true"]) {
    padding: 12px 14px;
  }

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-title]) {
    text-wrap: balance;
  }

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

  :global(.toaster [data-sonner-toast][data-styled="true"] [data-button]) {
    margin-inline: 0;
    height: 26px;
    padding-inline: 10px;
    border-radius: 6px;
  }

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

  :global(.toaster [data-sonner-toast].solus-toast-expanded [data-description]) {
    max-height: 33dvh;
    overflow-y: auto;
    overscroll-behavior: contain;
    white-space: pre-wrap;
  }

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
