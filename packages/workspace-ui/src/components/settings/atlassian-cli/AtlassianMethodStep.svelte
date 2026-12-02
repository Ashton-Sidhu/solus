<script lang="ts">
  /**
   * "How to connect", the first step of the one Atlassian entry
   * (docs/plans/atlassian-cli-server.md decision 1): through the Rovo MCP
   * server, or through the Atlassian CLI for a person whose organization does
   * not permit the callback of that server's sign-in.
   */
  import type { AtlassianConnectionMethod } from "./lib/cli-setup-steps";
  import AtlassianCliOptions from "./AtlassianCliOptions.svelte";

  interface Props {
    /** The id of the form, so a button outside it can submit it. */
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
      { value: "rovo", title: "Rovo MCP server", hint: "Atlassian hosts it. The sign-in returns to a callback on this computer." },
      { value: "cli", title: "Atlassian CLI", hint: `Solus installs and runs Atlassian’s CLI on ${hostLabel}. You sign in with a code. No callback.` },
    ]}
    bind:value={() => method, (value) => { method = value === "cli" ? "cli" : "rovo"; }} />
</form>
