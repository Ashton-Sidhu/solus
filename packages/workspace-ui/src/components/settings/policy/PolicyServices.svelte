<script lang="ts">
  import type { PolicyDocument } from "@solus/contracts/policy";
  import { Textarea } from "../../ui/textarea";
  import SettingsSelect from "../SettingsSelect.svelte";
  import { allowedServices, readServiceIds, withAllowedServices } from "./lib/policy-services";

  interface Props {
    document: PolicyDocument | null;
    readOnly: boolean;
    onChange: (document: PolicyDocument) => void;
  }

  let { document, readOnly, onChange }: Props = $props();

  const idPrefix = $props.id();
  const allowed = $derived(document ? allowedServices(document) : null);
  const isInert = $derived(readOnly || !document);
  let draft = $derived(allowed?.join("\n") ?? "");
  const read = $derived(readServiceIds(draft));

  const SCOPES: ReadonlyArray<{ value: "all" | "chosen"; label: string }> = [
    { value: "all", label: "All services" },
    { value: "chosen", label: "Only these services" },
  ];

  function chooseScope(scope: "all" | "chosen") {
    if (!document || (scope === "chosen") === !!allowed) return;
    onChange(withAllowedServices(document, scope === "chosen" ? [] : null));
  }

  function saveIds() {
    if (document && allowed && read.ok && read.ids.join() !== allowed.join()) onChange(withAllowedServices(document, read.ids));
  }
</script>

<fieldset class="flex flex-col gap-2 rounded-lg border border-border p-3" data-testid="policy-services">
  <legend class="sr-only">Outside services</legend>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div class="flex min-w-0 flex-col gap-0.5">
      <span class="text-workspace-chrome font-medium text-foreground" aria-hidden="true">Outside services</span>
      <span class="text-xs text-muted-foreground">
        {#if !document}
          Fix the issues in this document to choose services here.
        {:else}
          The services that people may install to start agent work (<code class="font-mono">sessions.limits.services</code>).
        {/if}
      </span>
    </div>
    <SettingsSelect options={SCOPES} value={allowed ? "chosen" : "all"} onSelect={chooseScope} ariaLabel="Outside services" disabled={isInert} compact />
  </div>
  {#if allowed}
    <div class="flex flex-col gap-1">
      <label for="{idPrefix}-ids" class="text-xs text-foreground">Service ids</label>
      <Textarea
        id="{idPrefix}-ids"
        rows={3}
        class="font-mono text-xs"
        spellcheck="false"
        placeholder="svc_…"
        disabled={isInert}
        aria-invalid={!read.ok}
        aria-describedby="{idPrefix}-hint"
        value={draft}
        oninput={(event) => (draft = event.currentTarget.value)}
        onblur={saveIds}
      />
      <p id="{idPrefix}-hint" class="text-xs {read.ok ? 'text-muted-foreground' : 'text-destructive'}">
        {read.ok ? "One id on each line. With no id, people cannot install a service." : `${read.invalid} is not a service id.`}
      </p>
    </div>
  {/if}
</fieldset>
