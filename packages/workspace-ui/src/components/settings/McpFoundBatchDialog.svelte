<script lang="ts">
  import { Dialog } from "bits-ui";
  import { SvelteSet } from "svelte/reactivity";
  import { FoundServerLabels } from "@solus/contracts/integrations/found-server-labels";
  import { Button } from "../ui/button";
  import { Checkbox } from "../ui/checkbox";
  import type { FoundBatch } from "../../contexts/mcp";

  interface Props {
    batch: FoundBatch;
    hostLabel: string;
    disabled: boolean;
    onClose: () => void;
    onConfirm: (useValues: ReadonlySet<string>) => void;
  }
  let { batch, hostLabel, disabled, onClose, onConfirm }: Props = $props();
  const useValues = new SvelteSet<string>();
  const entries = $derived(batch.servers.map(server => ({ server, labels: new FoundServerLabels(server, hostLabel) })));
  const testing = $derived(batch.action === "test");
  const action = $derived(testing ? "Test" : "Add");
  const count = $derived(batch.servers.length);
</script>

<Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop" />
    <Dialog.Content class="fixed inset-0 z-[10001] m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] flex-col gap-4 rounded-2xl bg-(--solus-popover-bg) p-5 text-workspace-chrome shadow-(--solus-popover-shadow)">
      <div class="flex flex-col gap-1">
        <Dialog.Title class="font-medium break-words text-foreground">{action} {count} {count === 1 ? "server" : "servers"} on {hostLabel}?</Dialog.Title>
        <Dialog.Description class="text-pretty text-(--solus-text-secondary)">
          {#if testing}
            Testing runs the listed commands and contacts the servers using their configured credentials to read their tools.
          {:else}
            Agents can use these servers once connected. Start commands and finish sign-in under Installed.
          {/if}
        </Dialog.Description>
      </div>
      <ul class="min-h-0 divide-y divide-border overflow-y-auto border-y border-border">
        {#each entries as { server, labels } (server.foundId)}
          <li class="flex flex-col gap-1 py-3 break-words">
            <p class="font-medium">{server.name}</p>
            <p class="text-chrome-dense text-muted-foreground">{labels.places}</p>
            <code class="text-chrome-dense break-all">{labels.target}</code>
            {#if server.projectOnly}
              <p class="text-chrome-dense text-(--solus-status-permission)">Project only. Review this repository entry before continuing.</p>
            {/if}
            {#if labels.missingProgram}
              <p class="text-chrome-dense text-(--solus-status-permission)">{labels.missingProgram}</p>
            {/if}
            {#if !testing && labels.fileValues}
              <label class="flex items-center gap-2 pt-1 text-chrome-dense pointer-coarse:min-h-11">
                <Checkbox checked={useValues.has(server.foundId)} onCheckedChange={(checked) => {
                  if (checked) useValues.add(server.foundId);
                  else useValues.delete(server.foundId);
                }} />{labels.fileValues}
              </label>
            {/if}
          </li>
        {/each}
      </ul>
      {#if entries.some(entry => entry.labels.port)}
        <p class="text-chrome-dense text-(--solus-status-permission)">Solus can’t verify the identity of servers on local ports. Any program on this host can answer.</p>
      {/if}
      <div class="flex justify-end gap-2">
        <Button variant="ghost" size="sm" class="pointer-coarse:min-h-11" onclick={onClose}>Cancel</Button>
        <Button size="sm" class="pointer-coarse:min-h-11" {disabled} onclick={() => onConfirm(useValues)}>{action} {count}</Button>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
