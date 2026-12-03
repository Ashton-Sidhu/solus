<script lang="ts">
  /** The fields of a cloud machine: a name, a size from the catalog, and inactivity sleep.
   *  "Create a cloud machine" on the Add machine and Solus Cloud pages uses them;
   *  with `setupOnly`, the machine card's edit mode shows its packages, setup script, and inactivity sleep. */
  import {
    DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES,
    MANAGED_HOST_IDLE_TIMEOUT_OPTIONS,
    formatManagedHostIdleTimeout,
    type ManagedHostCatalog,
  } from "@solus/contracts/uplink";
  import { defaultSize } from "../onboarding/lib/cloud-compute";
  import { Input } from "../ui/input";
  import * as Select from "../ui/select";
  import { Textarea } from "../ui/textarea";

  interface Props {
    catalog?: ManagedHostCatalog;
    name?: string;
    /** Null selects the catalog's default size. */
    sizeId?: string | null;
    idleTimeoutMinutes?: number;
    packages?: string;
    setupScript?: string;
    setupOnly?: boolean;
    namePlaceholder?: string;
    autofocusName?: boolean;
    disabled?: boolean;
    packagesInvalid?: boolean;
    setupScriptInvalid?: boolean;
  }

  let {
    catalog,
    name = $bindable(""),
    sizeId = $bindable(null),
    idleTimeoutMinutes = $bindable(DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES),
    packages = $bindable(""),
    setupScript = $bindable(""),
    setupOnly = false,
    namePlaceholder = "Cloud host",
    autofocusName = true,
    disabled = false,
    packagesInvalid = false,
    setupScriptInvalid = false,
  }: Props = $props();

  const selectedSizeId = $derived(catalog?.sizes.find((entry) => entry.id === sizeId)?.id ?? defaultSize(catalog)?.id ?? null);
</script>

{#snippet idleTimeoutField()}
  <div class="flex flex-col gap-1.5">
    <span class="text-[0.8125rem] text-(--solus-text-secondary)">Sleep after inactivity</span>
    <Select.Root
      type="single"
      value={String(idleTimeoutMinutes)}
      onValueChange={(value) => { idleTimeoutMinutes = Number(value); }}
      {disabled}
    >
      <Select.Trigger aria-label="Sleep after inactivity" class="w-full max-w-56 text-workspace-chrome">
        <span>{formatManagedHostIdleTimeout(idleTimeoutMinutes)}</span>
      </Select.Trigger>
      <Select.Content class="text-workspace-chrome">
        {#each MANAGED_HOST_IDLE_TIMEOUT_OPTIONS as minutes (minutes)}
          <Select.Item value={String(minutes)} label={formatManagedHostIdleTimeout(minutes)} />
        {/each}
      </Select.Content>
    </Select.Root>
  </div>
{/snippet}

{#if setupOnly}
  <div class="flex flex-col gap-2">
    <Input name="cloud-machine-packages" bind:value={packages} dictation={false} placeholder="apt packages, for example postgresql-client ripgrep" aria-label="Packages"
      aria-invalid={packagesInvalid} {disabled} class="font-mono text-chrome-dense" />
    <Textarea name="cloud-machine-setup" bind:value={setupScript} rows={3} dictation={false} placeholder="A script that runs when the machine starts" aria-label="Setup script"
      aria-invalid={setupScriptInvalid} {disabled} class="font-mono text-chrome-dense" />
    {@render idleTimeoutField()}
  </div>
{:else}
  <label class="flex flex-col gap-1.5">
    <span class="text-[0.8125rem] text-(--solus-text-secondary)">Name</span>
    <Input
      name="cloud-machine-name"
      bind:value={name}
      autofocus={autofocusName}
      placeholder={namePlaceholder}
      {disabled}
      class="text-workspace-chrome"
    />
  </label>
  {#if catalog && catalog.sizes.length > 1}
    <fieldset class="flex flex-col gap-1.5" {disabled}>
      <legend class="mb-1.5 text-[0.8125rem] text-(--solus-text-secondary)">Size</legend>
      <div class="grid grid-cols-2 gap-2 @container @[34rem]:grid-cols-4" role="radiogroup" aria-label="Size">
        {#each catalog.sizes as entry (entry.id)}
          <button
            type="button"
            role="radio"
            aria-checked={selectedSizeId === entry.id}
            onclick={() => (sizeId = entry.id)}
            class="flex flex-col rounded-lg border px-3 py-2 text-left {selectedSizeId === entry.id ? 'border-(--solus-status-running)/60 bg-(--solus-status-running-bg)' : 'border-border/60 hover:bg-(--wash-1)'}"
          >
            <span class="text-[0.8125rem] font-medium">{entry.label}</span>
            <span class="text-chrome-dense text-muted-foreground">{entry.detail}</span>
          </button>
        {/each}
      </div>
    </fieldset>
  {/if}
  {@render idleTimeoutField()}
{/if}
