<script lang="ts">
  import { AlertDialog } from "bits-ui";
  import { ArrowLeftRight, Check as CheckIcon, Ellipsis, Info, LoaderCircle as CircleNotchIcon, UserRound } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import ProviderConnectedCheck from "../settings/ProviderConnectedCheck.svelte";
  import { Button } from "../ui/button";
  import { RowCard } from "../ui/row-card";
  import ProviderLogo from "./ProviderLogo.svelte";
  import type { ProviderRow } from "./lib/host-onboarding";

  interface Props {
    rows: ProviderRow[];
    label: string;
    flush?: boolean;
    inkActions?: boolean;
  }

  let { rows, label, flush = false, inkActions = false }: Props = $props();
</script>

{#snippet actions(row: ProviderRow)}
  {#if row.state !== "busy" && row.update}
    {@const update = row.update}
    {#if update.confirmation}
      <AlertDialog.Root>
        <AlertDialog.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" aria-label="{update.label} for {row.label}" disabled={row.disabled || update.disabled}>
              {update.label}
            </Button>
          {/snippet}
        </AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop" />
          <AlertDialog.Content class="fixed inset-0 z-[10001] m-auto flex h-fit w-[min(26rem,calc(100vw-2rem))] flex-col gap-4 rounded-2xl bg-(--solus-popover-bg) p-5 text-workspace-chrome shadow-(--solus-popover-shadow)">
            <AlertDialog.Title class="font-medium">Manage {row.label} with Solus?</AlertDialog.Title>
            <AlertDialog.Description class="text-muted-foreground">{update.confirmation}</AlertDialog.Description>
            <div class="flex justify-end gap-2">
              <AlertDialog.Cancel>
                {#snippet child({ props })}
                  <Button {...props} variant="ghost" size="sm" class="pointer-coarse:min-h-11">Cancel</Button>
                {/snippet}
              </AlertDialog.Cancel>
              <AlertDialog.Action>
                {#snippet child({ props })}
                  <Button {...props} size="sm" class="pointer-coarse:min-h-11" disabled={row.disabled || update.disabled} onclick={update.run}>Install with Solus</Button>
                {/snippet}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    {:else}
      <Button variant="outline" size="sm" class="shrink-0" aria-label="{update.label} for {row.label}" disabled={row.disabled || update.disabled} onclick={update.run}>
        {update.label}
      </Button>
    {/if}
  {/if}
  {#if row.state !== "busy" && row.updateCheck}
    <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" aria-label="Check again for {row.label} updates" disabled={row.updateCheck.retry.disabled} onclick={row.updateCheck.retry.run}>Check again</Button>
  {/if}
  {#if row.state !== "busy" && row.secondary && !row.installation}
    <Button
      variant="ghost"
      size="sm"
      class="shrink-0 text-muted-foreground"
      aria-label="{row.secondary.label} for {row.label}"
      disabled={row.disabled}
      onclick={row.secondary.run}
    >
      {row.secondary.label}
    </Button>
  {/if}
  {#if row.state === "available"}
    <Button size="sm" class={["shrink-0", inkActions && "bg-foreground font-semibold text-background hover:bg-foreground/88"]} disabled={row.disabled} onclick={row.run}>
      {row.actionLabel}
    </Button>
  {/if}
  {#if row.installation && (row.secondary || row.installation.change)}
    {@const installation = row.installation}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground pointer-coarse:tap-area" disabled={row.state === "busy"} aria-label="More actions for {row.label}">
            <Ellipsis size={16} />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(20rem,calc(100vw-2rem))]">
        {#if row.secondary}
          <DropdownMenu.Item disabled={row.disabled} onSelect={row.secondary.run}><UserRound size={14} />{row.secondary.label}</DropdownMenu.Item>
        {/if}
        {#if installation.change}
          <DropdownMenu.Item class="items-start" disabled={row.disabled || installation.change.disabled} onSelect={installation.change.run}>
            <ArrowLeftRight size={14} class="mt-0.5" />
            <span class="min-w-0">
              <span class="block">{installation.change.label}</span>
              <span class="block break-all text-xs text-muted-foreground">{installation.change.description}</span>
            </span>
          </DropdownMenu.Item>
        {/if}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
{/snippet}

{#if flush}
  <div class="flex flex-col" role="list" aria-label={label}>
    {#each rows as row (row.id)}
      <div
        class="flex min-h-13 items-center gap-3 border-foreground/8 not-first:border-t"
        role="listitem"
      >
        <ProviderLogo provider={row.id} />
        <span class="flex min-w-0 flex-1 items-baseline gap-2">
          <span class="shrink-0 font-medium text-foreground">{row.label}</span>
          <span class="min-w-0 truncate text-[0.8125rem] text-muted-foreground" title={row.detail}>{row.detail}</span>
        </span>
        {@render actions(row)}
        {#if row.state === "busy"}
          <CircleNotchIcon size={14} class="shrink-0 animate-spin text-primary" />
        {:else if row.state === "done"}
          <CheckIcon size={14} strokeWidth={1.5} class="shrink-0 text-(--success)" aria-label="Done" />
        {/if}
      </div>
    {/each}
  </div>
{:else}
  <div role="list" aria-label={label}>
    <RowCard>
      {#each rows as row (row.id)}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5" role="listitem">
          <div class="flex min-w-48 flex-1 items-center gap-3">
            <ProviderLogo provider={row.id} />
            <div class="min-w-0 flex-1 space-y-0.5">
              <h3 class="flex min-h-5 items-center text-sm font-medium tracking-[-0.005em] text-foreground">
                {row.label}
                <ProviderConnectedCheck connected={row.state === "done"} provider={row.label} />
              </h3>
              <p class="whitespace-pre-line break-words text-pretty text-[13px] leading-[1.45] text-(--solus-text-secondary)" title={row.installation ? [row.installation.summary, row.installation.path].filter(Boolean).join(" · ") : undefined}>
                {row.detail}
              </p>
              {#if row.state !== "busy" && row.updateCheck}
                <p class="flex items-start gap-1.5 text-pretty text-[13px] leading-[1.45] text-(--solus-text-secondary)">
                  <Info size={14} class="mt-[0.15rem] shrink-0" aria-hidden="true" />
                  <span class="min-w-0 wrap-anywhere">{row.updateCheck.text}</span>
                </p>
              {/if}
            </div>
          </div>
          <div class="ml-auto flex shrink-0 items-center gap-2">
            {#if row.state === "busy"}
              <CircleNotchIcon size={14} class="shrink-0 animate-spin text-muted-foreground" aria-label="Working" />
            {/if}
            {@render actions(row)}
          </div>
        </div>
      {/each}
    </RowCard>
  </div>
{/if}
