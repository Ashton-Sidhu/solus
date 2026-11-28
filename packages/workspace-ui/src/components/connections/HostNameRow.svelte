<script lang="ts">
  import { Dialog } from "bits-ui";
  import { HOST_LABEL_MAX_LENGTH } from "@solus/contracts/host-list";
  import { cloudHostSettingsUrl } from "@solus/client-core/known-host";
  import { localApi } from "@solus/client-core/local-api";
  import { serversStore, type ServerItem } from "../../contexts";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { toasts } from "../../lib/toasts";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";

  let { host }: { host: ServerItem } = $props();
  const canRename = $derived(serversStore.canRename(host.id));
  const settingsUrl = $derived(cloudHostSettingsUrl(host.uplink));
  let open = $state(false);
  let name = $state("");
  let saving = $state(false);
  let error = $state("");
  const canSave = $derived(!!name.trim() && name.trim() !== host.label && !saving);

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => open });

  function setOpen(next: boolean) {
    if (saving) return;
    if (next) {
      name = host.label;
      error = "";
    }
    open = next;
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!canSave) return;
    saving = true;
    error = "";
    try {
      await serversStore.rename(host.id, name);
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Try again.";
    } finally {
      saving = false;
    }
  }

  async function openAccountSettings(url: string) {
    if (!await localApi.openExternal(url).catch(() => false)) {
      toasts.error("Could not open host settings in Solus Cloud");
    }
  }
</script>

{#if canRename || settingsUrl}
  <SettingsRow label="Host name" description={host.label}>
    {#snippet control()}
      {#if settingsUrl}
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void openAccountSettings(settingsUrl)}>
          Rename in Solus Cloud
        </Button>
      {:else}
        <Dialog.Root bind:open={() => open, setOpen}>
          <Dialog.Trigger>
            {#snippet child({ props })}
              <Button {...props} variant="outline" size="sm" class="pointer-coarse:min-h-11">
                Rename…
              </Button>
            {/snippet}
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop" />
            <Dialog.Content class="fixed inset-0 z-[10001] m-auto flex h-fit w-[min(26rem,calc(100vw-2rem))] flex-col gap-4 rounded-2xl bg-(--solus-popover-bg) p-5 text-workspace-chrome shadow-(--solus-popover-shadow)">
              <Dialog.Title class="font-medium">Rename host</Dialog.Title>
              <Dialog.Description class="sr-only">Set the name in your saved host list.</Dialog.Description>
              <form class="flex flex-col gap-4" onsubmit={save}>
                <label class="flex flex-col gap-1.5">
                  Host name
                  <Input bind:value={name} maxlength={HOST_LABEL_MAX_LENGTH} required disabled={saving} dictation={false} />
                </label>
                {#if error}<p role="alert" class="text-destructive">{error}</p>{/if}
                <div class="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" disabled={saving} onclick={() => setOpen(false)}>Cancel</Button>
                  <Button type="submit" size="sm" disabled={!canSave}>
                    {saving ? "Saving…" : "Save"}
                  </Button>
                </div>
              </form>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      {/if}
    {/snippet}
  </SettingsRow>
{/if}
