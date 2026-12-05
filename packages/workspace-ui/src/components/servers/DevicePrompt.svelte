<script lang="ts">
  import { localApi } from "@solus/client-core/local-api";
  import { ExternalLink as ArrowSquareOutIcon, LoaderCircle as CircleNotchIcon } from "@lucide/svelte";
  import DeviceCode from "../device-code/DeviceCode.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import StepRail from "../steps/StepRail.svelte";
  import { devicePromptSteps } from "./lib/device-prompt-steps";

  interface Props {
    url: string;
    code?: string;
    requiresCodeInput?: boolean;
    why: string;
    onsubmit?: (code: string) => Promise<void>;
    oncancel?: () => void;
    label?: string;
  }

  let {
    url,
    code,
    requiresCodeInput = false,
    why,
    onsubmit,
    oncancel,
    label = "your provider",
  }: Props = $props();
  let returnedCode = $state("");
  let submitState = $state<"idle" | "submitting" | "sent">("idle");
  const steps = $derived(devicePromptSteps(code ? "enter-code" : requiresCodeInput ? "paste-code" : "approve", submitState === "sent"));

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!onsubmit || !returnedCode.trim() || submitState !== "idle") return;
    submitState = "submitting";
    try {
      await onsubmit(returnedCode);
      submitState = "sent";
      returnedCode = "";
    } catch {
      submitState = "idle";
    }
  }
</script>

<div class="text-xs mt-3 flex flex-col gap-2.5">
  <p class="text-pretty leading-relaxed text-(--solus-text-tertiary)">{why}</p>
  <div class="text-activity-label">
    <StepRail {steps}>
      {#snippet detail(_step, index)}
        {#if index === 1 && code}
          <div class="mt-2"><DeviceCode {code} /></div>
        {:else if index === 1 && requiresCodeInput && submitState === "sent"}
          <span class="mt-2 flex items-center gap-2 text-xs text-(--muted-foreground)" role="status">
            <CircleNotchIcon size={12} class="shrink-0 animate-spin text-(--solus-accent)" />
            Waiting for {label} to accept it.
          </span>
        {:else if index === 1 && requiresCodeInput}
          <form class="mt-2 flex items-center gap-2" onsubmit={submit}>
            <Input
              bind:value={returnedCode}
              class="h-8 min-w-0 flex-1"
              placeholder="Paste code"
              autocomplete="one-time-code"
              aria-label="{label} sign-in code"
              dictation={false}
              disabled={submitState === "submitting"}
              autofocus
            />
            <Button
              type="submit"
              class="h-8 px-3"
              size="sm"
              variant={returnedCode.trim() ? "default" : "secondary"}
              disabled={!returnedCode.trim() || submitState === "submitting"}
            >
              {submitState === "submitting" ? "Sending…" : "Submit"}
            </Button>
          </form>
        {/if}
      {/snippet}
    </StepRail>
  </div>
  <div class={requiresCodeInput ? "-mx-2.5 flex items-center justify-between" : "flex items-center gap-2"}>
    <Button
      size="sm"
      variant={requiresCodeInput ? "ghost" : "default"}
      class={requiresCodeInput ? "text-muted-foreground" : undefined}
      onclick={() => void localApi.openExternal(url)}
    >
      Open sign-in page
      <ArrowSquareOutIcon data-icon="inline-end" />
    </Button>
    {#if oncancel}
      <Button size="sm" variant="ghost" class="text-muted-foreground" onclick={oncancel}>Cancel</Button>
    {/if}
  </div>
</div>
