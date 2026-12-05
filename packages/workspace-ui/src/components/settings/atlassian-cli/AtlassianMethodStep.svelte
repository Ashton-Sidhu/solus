<script lang="ts">
  import type { AtlassianConnectionMethod } from "./lib/cli-setup-steps";
  import AtlassianCliOptions from "./AtlassianCliOptions.svelte";

  interface Props {
    formId: string;
    hostLabel: string;
    disabled?: boolean;
    onChoose: (method: AtlassianConnectionMethod) => void;
  }

  let { formId, hostLabel, disabled = false, onChoose }: Props = $props();

  let method = $state<AtlassianConnectionMethod>("rovo");
</script>

<form id={formId} onsubmit={(event) => { event.preventDefault(); onChoose(method); }}>
  <AtlassianCliOptions legend="How to connect" name="atlassian-connection-method" {disabled}
    options={[
      { value: "rovo", title: "Rovo MCP server", hint: "Hosted by Atlassian." },
      { value: "cli", title: "Atlassian CLI", hint: `Runs on ${hostLabel}. Needs no callback.` },
    ]}
    bind:value={() => method, (value) => { method = value === "cli" ? "cli" : "rovo"; }} />
</form>
