<script lang="ts">
  import type { Snippet } from 'svelte'
  import {
    ShieldCheck as PermissionIcon,
    MessageSquareText as QuestionIcon,
    Server as HostIcon,
    TriangleAlert as WarningIcon,
  } from '@lucide/svelte'
  import ProviderMark from '../ui/ProviderMark.svelte'
  import type { ProviderMarkId } from '../insights/lib/provider'

  interface Props {
    type: 'permission' | 'question' | 'host'
    title: string
    mark?: ProviderMarkId
    tone?: 'neutral' | 'destructive'
    blocking?: boolean
    testId: string
    rail?: Snippet
    children: Snippet
    footer: Snippet
  }

  let { type, title, mark = null, tone = 'neutral', blocking = true, testId, rail, children, footer }: Props = $props()
</script>

<div class="py-1 animate-msg-in-side">
  <section
    class="interrupt-card flex min-w-0 flex-col"
    class:is-quiet={!blocking}
    class:is-destructive={tone === 'destructive'}
    data-testid={testId}
  >
    <div class="interrupt-eyebrow px-4.5 pt-3.5">
      <span class="interrupt-eyebrow-glyph" class:has-mark={!!mark && tone !== 'destructive' && type === 'question'}>
        {#if tone === 'destructive'}<WarningIcon size={13} strokeWidth={2.4} />
        {:else if type === 'permission'}<PermissionIcon size={13} strokeWidth={2.4} />
        {:else if type === 'host'}<HostIcon size={13} strokeWidth={2.4} />
        {:else if mark}<ProviderMark {mark} size={13} transparent />
        {:else}<QuestionIcon size={13} strokeWidth={2.4} />{/if}
      </span>
      <span class="interrupt-eyebrow-title min-w-0 truncate">{title}</span>
      <span class="flex-1"></span>
      {#if rail}<span class="interrupt-rail">{@render rail()}</span>{/if}
    </div>
    <div class="flex min-w-0 flex-col gap-3 px-4.5 pt-3.5 pb-4.5">
      {@render children()}
    </div>
    <div class="interrupt-footer py-2.5 pr-3 pl-4.5 [&:not(:has(*))]:hidden">
      {@render footer()}
    </div>
  </section>
</div>

<style>

  :global(.interrupt-card) {
    overflow: hidden;
    border: 0.0625rem solid color-mix(in oklch, var(--foreground) 11%, transparent);
    border-radius: 0.875rem;
    background: var(--solus-tx-card-bg);
    box-shadow:
      0 0.0625rem 0.125rem color-mix(in oklch, var(--foreground) 5%, transparent),
      0 0.75rem 1.75rem -0.75rem color-mix(in oklch, var(--foreground) 18%, transparent);
    font-size: var(--text-transcript-card);
  }
  :global(.interrupt-card.is-quiet) {
    box-shadow: 0 0.0625rem 0.125rem color-mix(in oklch, var(--foreground) 5%, transparent);
  }
  :global(.interrupt-card.is-destructive) {
    border-color: color-mix(in oklch, var(--destructive) 35%, transparent);
    box-shadow:
      0 0 0 0.1875rem color-mix(in oklch, var(--destructive) 6%, transparent),
      0 0.0625rem 0.125rem color-mix(in oklch, var(--foreground) 5%, transparent),
      0 0.75rem 1.75rem -0.75rem color-mix(in oklch, var(--destructive) 20%, transparent);
  }

  .interrupt-eyebrow {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.625rem;
    font-size: 0.8125rem;
    color: var(--solus-text-tertiary);
  }
  .interrupt-eyebrow-glyph {
    display: inline-flex;
    width: 1.375rem;
    height: 1.375rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    border-radius: 0.375rem;
    background: var(--solus-accent-soft);
    color: var(--solus-accent);
  }
  .interrupt-eyebrow-glyph.has-mark {
    background: transparent;
  }
  .interrupt-eyebrow-title {
    font-weight: 500;
    color: var(--solus-text-secondary);
  }
  .interrupt-card.is-destructive .interrupt-eyebrow-glyph {
    background: color-mix(in oklch, var(--destructive) 10%, transparent);
    color: var(--destructive);
  }
  .interrupt-card.is-destructive .interrupt-eyebrow-title {
    color: var(--destructive);
  }
  .interrupt-rail {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.75rem;
    white-space: nowrap;
    font-size: var(--text-transcript-meta);
    font-variant-numeric: tabular-nums;
  }

  .interrupt-footer {
    border-top: 0.0625rem solid color-mix(in oklch, var(--foreground) 10%, transparent);
  }

  :global(.interrupt-title) {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 500;
    line-height: 1.5;
    color: var(--solus-text-primary);
    text-wrap: pretty;
  }
  :global(.interrupt-title strong) {
    font-weight: inherit;
  }

  :global(.interrupt-key) {
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--muted-foreground);
  }
  :global(:is(.interrupt-pill.is-filled, .interrupt-send) .interrupt-key) {
    color: inherit;
    opacity: 0.65;
  }
  @media (pointer: coarse) {
    :global(.interrupt-key) {
      display: none;
    }
  }

  :global(.interrupt-link) {
    border: none;
    background: transparent;
    padding: 0;
    font-size: var(--text-transcript-meta);
    font-weight: 500;
    color: var(--solus-text-secondary);
    cursor: pointer;
    transition: color var(--duration-quick) var(--ease-premium);
  }
  :global(.interrupt-link:hover:not(:disabled)) {
    color: var(--solus-text-primary);
  }
  :global(.interrupt-link:disabled) {
    opacity: 0.5;
    cursor: default;
  }

  :global(.interrupt-pill) {
    display: inline-flex;
    height: 2rem;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5rem;
    border: none;
    border-radius: 0.5rem;
    background: transparent;
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 18%, transparent);
    padding: 0 0.75rem;
    white-space: nowrap;
    color: var(--solus-text-primary);
    font-size: 0.8125rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      background var(--duration-quick) var(--ease-premium),
      color var(--duration-quick) var(--ease-premium),
      transform 80ms var(--ease-premium);
  }
  :global(.interrupt-pill:hover:not(:disabled)) {
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
  }
  :global(.interrupt-pill:active:not(:disabled)) {
    transform: scale(0.985);
  }
  :global(.interrupt-pill.is-filled) {
    background: var(--foreground);
    box-shadow: 0 0.0625rem 0.125rem color-mix(in oklch, var(--foreground) 30%, transparent);
    padding: 0 0.75rem 0 0.875rem;
    color: var(--background);
    font-weight: 600;
  }
  :global(.interrupt-pill.is-filled:hover:not(:disabled)) {
    background: color-mix(in oklch, var(--foreground) 88%, var(--background));
  }
  :global(.interrupt-pill.is-text) {
    background: transparent;
    box-shadow: none;
    color: var(--solus-text-secondary);
  }
  :global(.interrupt-pill.is-text:hover:not(:disabled)) {
    background: transparent;
    color: var(--solus-text-primary);
  }
  :global(.interrupt-pill.is-text.is-deny:hover:not(:disabled)) {
    color: var(--destructive);
  }
  :global(.interrupt-pill:disabled) {
    opacity: 0.5;
    cursor: default;
  }
  :global(.interrupt-pill:focus-visible) {
    outline: 0.125rem solid var(--solus-tx-focus-ring);
    outline-offset: 0.125rem;
  }
  @media (pointer: coarse) {
    :global(.interrupt-pill) {
      height: 2.25rem;
    }
  }

  :global(.interrupt-choice) {
    border: none;
    border-radius: 0.625rem;
    background: var(--solus-tx-card-bg);
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 11%, transparent);
    cursor: pointer;
    transition:
      background var(--duration-quick) var(--ease-premium),
      box-shadow var(--duration-quick) var(--ease-premium);
  }
  :global(.interrupt-choice:hover:not(:disabled, [aria-disabled='true'])) {
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 22%, transparent);
  }
  :global(.interrupt-choice:is(.is-selected, [aria-selected='true'], [aria-checked='true'])) {
    background: color-mix(in oklch, var(--foreground) 4%, var(--solus-tx-card-bg));
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 30%, transparent);
  }
  :global(.interrupt-choice:focus-visible) {
    outline: 0.125rem solid var(--solus-tx-focus-ring);
    outline-offset: 0.125rem;
  }
  :global(.interrupt-choice:disabled) {
    opacity: 0.6;
    cursor: not-allowed;
  }
  :global(.interrupt-choice-icon) {
    display: inline-flex;
    width: 2rem;
    height: 2rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    border-radius: 0.5rem;
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    color: var(--solus-text-primary);
  }
  @media (pointer: coarse) {
    :global(.interrupt-choice) {
      min-height: 3rem;
    }
  }

  :global(.interrupt-bar) {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    border-radius: 0.625rem;
    padding: 0.375rem 0.375rem 0.375rem 0.75rem;
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 18%, transparent);
    transition: box-shadow var(--duration-quick) var(--ease-premium);
  }
  :global(.interrupt-bar:focus-within) {
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 32%, transparent);
  }
  :global(.interrupt-field) {
    overflow: hidden;
    border-radius: 0.625rem;
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 18%, transparent);
    transition: box-shadow var(--duration-quick) var(--ease-premium);
  }
  :global(.interrupt-field:focus-within) {
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 32%, transparent);
  }
  :global(.interrupt-field > .interrupt-bar) {
    border-radius: 0;
    box-shadow: none;
  }
  :global(.interrupt-send) {
    display: inline-flex;
    height: 2rem;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5rem;
    border: none;
    border-radius: 0.5rem;
    background: var(--foreground);
    box-shadow: 0 0.0625rem 0.125rem color-mix(in oklch, var(--foreground) 30%, transparent);
    padding: 0 0.75rem 0 0.875rem;
    white-space: nowrap;
    color: var(--background);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: background var(--duration-quick) var(--ease-premium);
  }
  :global(.interrupt-send:hover:not(:disabled)) {
    background: color-mix(in oklch, var(--foreground) 88%, var(--background));
  }
  :global(.interrupt-send:disabled) {
    opacity: 0.5;
    cursor: default;
  }
  :global(.interrupt-send:focus-visible) {
    outline: 0.125rem solid var(--solus-tx-focus-ring);
    outline-offset: 0.125rem;
  }
  @media (pointer: coarse) {
    :global(.interrupt-send) {
      height: 2.25rem;
    }
  }

  :global(.interrupt-payload) {
    overflow: hidden;
    border-radius: 0.5rem;
    background: color-mix(in oklch, var(--foreground) 2.5%, transparent);
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 10%, transparent);
  }
  :global(.interrupt-payload-bar) {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.875rem 0.25rem;
  }
  :global(.interrupt-payload-label) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--solus-code-font-family);
    font-size: var(--text-transcript-meta);
    color: var(--solus-text-secondary);
  }

  :global(.interrupt-divider) {
    height: 0.0625rem;
    margin: 0.0625rem 0.5rem;
    background: var(--solus-tx-divider);
    opacity: 0.8;
  }

  :global(.interrupt-chip) {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    border-radius: 0.4375rem;
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 10%, transparent);
    padding: 0.0625rem 0.5rem;
    vertical-align: 0.0625em;
    font-size: 0.8em;
    font-weight: 600;
    line-height: 1.6;
    letter-spacing: 0;
    color: var(--solus-text-primary);
  }
  :global(.interrupt-chip svg) {
    flex-shrink: 0;
    color: var(--solus-text-secondary);
  }

  :global(.interrupt-detail-table) {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 0.875rem;
    font-family: var(--solus-code-font-family);
    font-size: var(--text-transcript-meta);
    color: var(--solus-text-secondary);
    overflow-wrap: anywhere;
  }
</style>
