<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { CompletionSource } from "@codemirror/autocomplete";
  import { formatComboText } from "../../lib/keybindings/match";
  import { Button } from "../ui/button";
  import EditorField from "./EditorField.svelte";
  import type { EditorFieldLanguage } from "./lib/editor-field";
  import { unsavedText } from "./lib/unsaved-drafts.svelte";

  interface Props {
    draftKey: string;
    label: string;
    value: string;
    language: EditorFieldLanguage;
    onSave: (text: string) => string | null | Promise<string | null>;
    onDraft?: (text: string) => void;
    validate?: (text: string) => string | null;
    placeholder?: string;
    readOnlyReason?: string;
    maxLength?: number;
    complete?: CompletionSource;
    autofocus?: boolean;
    onDismiss?: () => void;
    testId?: string;
  }

  let {
    draftKey,
    label,
    value,
    language,
    onSave,
    onDraft,
    validate,
    placeholder,
    readOnlyReason,
    maxLength,
    complete,
    autofocus = false,
    onDismiss,
    testId,
  }: Props = $props();

  const saveKey = formatComboText({ mod: true, code: "Enter" });

  const draft = $derived(readOnlyReason ? undefined : unsavedText.draftOf(draftKey));
  const hasDraft = $derived(draft !== undefined);
  let refusal = $state<string | null>(null);
  const problem = $derived(refusal ?? (draft === undefined ? null : (validate?.(draft) ?? null)));
  const isTooLong = $derived(draft !== undefined && maxLength !== undefined && draft.length > maxLength);
  const canSave = $derived(hasDraft && !isTooLong && (refusal !== null || problem === null));

  let field = $state<ReturnType<typeof EditorField> | null>(null);
  let isSaving = $state(false);
  let showsSaved = $state(false);
  let savedTimer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    if (draft !== undefined) onDraft?.(draft);
  });
  onDestroy(() => clearTimeout(savedTimer));

  export function focus(): void {
    field?.focus();
  }

  function edit(next: string) {
    refusal = null;
    showsSaved = false;
    if (next === value) unsavedText.drop(draftKey);
    else unsavedText.keep(draftKey, label, next);
    onDraft?.(next);
  }

  function cancel() {
    refusal = null;
    field?.collapse();
    if (!hasDraft) {
      onDismiss?.();
      return;
    }
    unsavedText.drop(draftKey);
    onDraft?.(value);
    field?.focus();
  }

  async function save() {
    const sent = draft;
    if (sent === undefined || !canSave || isSaving) return;
    isSaving = true;
    const problemFromSave = await onSave(sent);
    isSaving = false;
    if (unsavedText.draftOf(draftKey) !== sent) return;
    refusal = problemFromSave;
    if (refusal) return;
    unsavedText.drop(draftKey);
    field?.collapse();
    field?.focus();
    showsSaved = true;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (showsSaved = false), 2000);
  }
</script>

<EditorField
  bind:this={field}
  {label}
  {language}
  value={draft ?? value}
  onChange={readOnlyReason ? undefined : edit}
  {readOnlyReason}
  {maxLength}
  {placeholder}
  {complete}
  {autofocus}
  {testId}
  status={problem ? { tone: "problem", text: problem } : null}
  hasUnsavedText={hasDraft}
  notice={showsSaved ? "Saved" : null}
  onSubmit={() => void save()}
  onCancel={hasDraft || onDismiss ? cancel : undefined}
  actions={readOnlyReason ? undefined : saveActions}
/>

{#snippet saveActions()}
  <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" disabled={!hasDraft && !onDismiss} onclick={cancel}>Cancel</Button>
  <Button size="sm" class="gap-1.5 pointer-coarse:min-h-11" disabled={!canSave || isSaving} onclick={() => void save()}>
    Save
    <span class="font-normal opacity-75 pointer-coarse:hidden" aria-hidden="true">{saveKey}</span>
  </Button>
{/snippet}
