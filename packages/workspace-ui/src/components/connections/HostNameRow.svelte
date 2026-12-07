<script lang="ts">
  import { Dialog } from "bits-ui";
  import { HOST_LABEL_MAX_LENGTH } from "@solus/contracts/host-list";
  import { HOST_CLOUD_LABEL_MAX_LENGTH } from "@solus/contracts/uplink";
  import { serversStore, type ServerItem } from "../../contexts";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";

  let { host, environment = false }: { host: ServerItem; environment?: boolean } = $props();
  const machine = $derived(hosts.get(host.id));
  const config = $derived(machine.capabilityRecord);
  const canRename = $derived(environment
    ? host.readiness === "ready" && config?.environmentName !== undefined && !!machine.serverInfoRecord && machine.me.may("host.admin")
    : serversStore.canRename(host.id));
  const label = $derived(environment ? "Environment name" : host.uplink?.kind === "cloud" ? "Organization label" : "Saved host label");
  const current = $derived(environment ? config?.environmentName ?? "" : host.label);
  const maxLength = $derived(!environment && host.uplink?.kind === "cloud" ? HOST_CLOUD_LABEL_MAX_LENGTH : HOST_LABEL_MAX_LENGTH);
  let open = $state(false);
  let name = $state("");
  let saving = $state(false);
  let error = $state("");
  const canSave = $derived((environment || !!name.trim()) && name.trim() !== current && !saving);

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => open });

  function setOpen(next: boolean) {
    if (saving) return;
    if (next) {
      name = current;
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
      if (environment) await serverConnections.apiFor(host.id).environmentNameSet(name.trim() || null);
      else await serversStore.rename(host.id, name);
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Try again.";
    } finally {
      saving = false;
    }
  }
</script>

{#if canRename}
  <SettingsRow {label} description={environment ? config?.environmentName ?? config?.name : host.label}>
    {#snippet control()}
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
            <Dialog.Title class="font-medium">{label}</Dialog.Title>
            <Dialog.Description class={environment ? "text-muted-foreground" : "sr-only"}>
              {environment ? "Leave empty to use the machine name." : host.uplink?.kind === "cloud"
                ? "Set the name shown to everyone in your organization."
                : "Set the name in your saved host list."}
            </Dialog.Description>
            <form class="flex flex-col gap-4" onsubmit={save}>
              <label class="flex flex-col gap-1.5">
                {label}
                <Input bind:value={name} maxlength={maxLength} required={!environment} disabled={saving} dictation={false} />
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
    {/snippet}
  </SettingsRow>
{/if}
