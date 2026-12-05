<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { X as XIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import {
    missingArguments,
    type ArgumentField,
    type ArgumentValue,
  } from "@solus/client-core/integration-prompts";

  interface Props {
    title: string;
    description?: string;
    fields: ArgumentField[];
    initialValues?: ArgumentValue[];
    submitLabel?: string;
    isSubmitting?: boolean;
    error?: string;
    onSubmit: (values: ArgumentValue[]) => void;
    onClose: () => void;
  }

  let {
    title,
    description = "",
    fields,
    initialValues = [],
    submitLabel = "Send",
    isSubmitting = false,
    error = "",
    onSubmit,
    onClose,
  }: Props = $props();

  const formId = $props.id();
  let values = $state<ArgumentValue[]>(
    untrack(() =>
      fields.map((field) => ({
        name: field.name,
        value: initialValues.find((entry) => entry.name === field.name)?.value ?? "",
      })),
    ),
  );
  let hasTriedSend = $state(false);
  const missing = $derived(missingArguments(fields, values));
  let inputs = $state<(HTMLInputElement | null)[]>(untrack(() => fields.map(() => null)));

  onMount(() => {
    (inputs.find((input, index) => input && !values[index]?.value) ?? inputs[0])?.focus();
  });

  function submit() {
    if (isSubmitting) return;
    hasTriedSend = true;
    if (missing.length) {
      inputs[fields.findIndex((field) => field.name === missing[0])]?.focus();
      return;
    }
    onSubmit(values);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  }
</script>

<form
  class="mx-1.5 mt-1.5 flex flex-col gap-2 rounded-xl bg-(--solus-surface-hover) p-2.5 text-workspace-chrome"
  aria-labelledby="{formId}-title"
  onsubmit={(event) => {
    event.preventDefault();
    submit();
  }}
  data-testid="prompt-argument-form"
>
  <div class="flex min-w-0 items-start gap-2">
    <div class="min-w-0 flex-1">
      <div id="{formId}-title" class="truncate font-mono font-medium text-(--solus-text-primary)">{title}</div>
      {#if description}
        <div class="mt-0.5 line-clamp-2 text-(--solus-text-tertiary)">{description}</div>
      {/if}
    </div>
    <Button variant="ghost" size="icon-sm" type="button" class="pointer-coarse:size-11" aria-label="Close" onclick={onClose} onkeydown={handleKeyDown}>
      <XIcon size={16} />
    </Button>
  </div>

  <div class="grid gap-2 @min-[30rem]/composer:grid-cols-2">
    {#each fields as field, index (field.name)}
      {@const isMissing = hasTriedSend && missing.includes(field.name)}
      <label class="flex min-w-0 flex-col gap-1">
        <span class="flex min-w-0 items-baseline gap-1.5">
          <span class="truncate font-mono text-(--solus-text-secondary)">{field.name}</span>
          {#if field.required}
            <span class={isMissing ? "text-(--solus-status-error)" : "text-(--solus-text-tertiary)"}>
              {isMissing ? "Required" : "required"}
            </span>
          {/if}
        </span>
        <Input
          bind:ref={inputs[index]}
          bind:value={values[index].value}
          class="h-8 min-w-0 text-workspace-chrome"
          placeholder={field.description ?? ""}
          aria-required={field.required}
          aria-invalid={isMissing}
          disabled={isSubmitting}
          mic={false}
          onkeydown={handleKeyDown}
        />
      </label>
    {/each}
  </div>

  <div class="flex min-w-0 items-center gap-2">
    <span class="min-w-0 flex-1 truncate {error ? 'text-(--solus-status-error)' : 'text-(--solus-text-tertiary)'}" role={error ? "alert" : undefined}>
      {#if error}
        {error}
      {:else}
        <span class="font-mono text-(--solus-text-primary)">⇥</span> next field ·
        <span class="font-mono text-(--solus-text-primary)">⏎</span> {submitLabel.toLowerCase()} ·
        <span class="font-mono text-(--solus-text-primary)">esc</span> close
      {/if}
    </span>
    <Button size="sm" type="submit" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isSubmitting} onkeydown={handleKeyDown}>
      {isSubmitting ? "Sending…" : submitLabel}
    </Button>
  </div>
</form>
