<script lang="ts">
  import type { PromptDelivery } from "@solus/contracts/types";
  import AutomationRailSelect from "./AutomationRailSelect.svelte";

  interface Props {
    targetSessionId: string;
    delivery: PromptDelivery;
    disabled: boolean;
    sessions: { sessionId: string; title: string | null }[];
    onChange: (sessionId: string, delivery: PromptDelivery) => void;
  }
  let { targetSessionId, delivery, disabled, sessions, onChange }: Props = $props();
</script>

<AutomationRailSelect
  label="Target session"
  value={targetSessionId}
  placeholder={targetSessionId}
  {disabled}
  menuClass="w-80 max-h-80 overflow-y-auto"
  options={[
    { value: "", label: "New session per run" },
    ...sessions.map((item) => ({ value: item.sessionId, label: item.title || item.sessionId })),
  ]}
  onSelect={(id) => onChange(id, id ? delivery : "queue")}
/>
{#if targetSessionId}
  <AutomationRailSelect
    label="Delivery"
    value={delivery}
    {disabled}
    options={[{ value: "queue", label: "Queue" }, { value: "steer", label: "Steer or start" }]}
    onSelect={(value) => onChange(targetSessionId, value === "steer" ? "steer" : "queue")}
  />
  <p class="m-0 px-2.5 py-1.5 text-xs leading-normal text-(--solus-text-tertiary)">
    {delivery === "steer" ? "Steer the active turn when safe. Otherwise, queue the prompt." : "Wait for the current turn to finish."}
    Start a turn when idle. Use the session’s model, folder and permissions.
  </p>
{/if}
