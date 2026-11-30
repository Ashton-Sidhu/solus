<script lang="ts">
  /** The host addresses where a webhook takes requests (docs/webhooks.md): the
   *  owner sees the URL at each one, copies it, removes an address, or adds one.
   *  A request at an address that is not in the list gets 404. */
  import { Copy as CopyIcon, Plus as PlusIcon, X as XIcon } from "@lucide/svelte";
  import { HOST_ADDRESS_REACH, type HostAddressSource } from "@solus/contracts/host-addresses";
  import type { Webhook, WebhookUrl } from "@solus/contracts/webhooks";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { addableAddresses, addressLabel, addressMissingText, reachLabel, urlAt } from "./lib/webhook-reachability";

  let {
    webhook,
    urls,
    isOwner,
    disabled,
    onAdd,
    onRemove,
    onCopy,
  }: {
    webhook: Webhook;
    /** The owner's read: one URL for each host address. Null for another person. */
    urls: WebhookUrl[] | null;
    isOwner: boolean;
    disabled: boolean;
    onAdd: (source: HostAddressSource) => void;
    onRemove: (source: HostAddressSource) => void;
    onCopy: (url: string) => void;
  } = $props();

  const addable = $derived(addableAddresses(webhook));
</script>

{#if webhook.addresses.length === 0}
  <p class="text-sm text-muted-foreground">This webhook takes requests at no address. Add one to give it a URL.</p>
{:else}
  <ul class="flex flex-col gap-2">
    {#each webhook.addresses as source (source)}
      {@const url = urlAt(urls, source)}
      <li class="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border/50 p-3">
        <div class="flex min-w-0 items-center gap-2">
          <span class="truncate text-sm font-medium">{addressLabel(source)}</span>
          <span class="shrink-0 rounded-full border border-border/60 px-2 text-xs text-muted-foreground">{reachLabel(HOST_ADDRESS_REACH[source])}</span>
          {#if isOwner}
            <Button
              variant="ghost"
              size="icon-sm"
              class="ml-auto shrink-0 text-muted-foreground pointer-coarse:tap-area"
              {disabled}
              title="Remove this address"
              aria-label="Remove {addressLabel(source)}"
              onclick={() => onRemove(source)}
            >
              <XIcon size={16} />
            </Button>
          {/if}
        </div>
        {#if url}
          <div class="flex min-w-0 items-start gap-2">
            <code class="min-w-0 flex-1 rounded-md bg-muted/50 p-2 font-mono text-xs break-all select-text">{url}</code>
            <Button size="sm" variant="outline" class="shrink-0 pointer-coarse:min-h-11" {disabled} aria-label="Copy the {addressLabel(source)} URL" onclick={() => onCopy(url)}>
              <CopyIcon size={14} /> Copy
            </Button>
          </div>
        {:else if url === null}
          <p class="text-xs text-muted-foreground">This host does not have this address now. {addressMissingText(source)}</p>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

{#if !isOwner}
  <p class="text-sm text-muted-foreground">Only the owner sees the URLs.</p>
{:else if addable.length > 0}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger {disabled}>
      {#snippet child({ props })}
        <Button {...props} size="sm" variant="outline" class="self-start pointer-coarse:min-h-11"><PlusIcon size={14} /> Add address</Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="start" sideOffset={6} class="w-[min(18rem,calc(100vw-2rem))]">
      {#each addable as source (source)}
        <DropdownMenu.Item onSelect={() => onAdd(source)}>
          <span class="min-w-0 flex-1 truncate">{addressLabel(source)}</span>
          <span class="shrink-0 text-xs text-muted-foreground">
            {urlAt(urls, source) === null ? "Not on this host now" : reachLabel(HOST_ADDRESS_REACH[source])}
          </span>
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
