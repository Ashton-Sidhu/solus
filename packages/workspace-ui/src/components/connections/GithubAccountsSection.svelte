<script lang="ts">
  import { X as XIcon } from "@lucide/svelte";
  import { githubAccountRuleTarget, githubAccountRules, withGithubAccountRule, type GithubAccountChoice } from "@solus/contracts/github-auth";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { ACTIVE_GH_LOGIN, githubLoginOptions } from "./lib/github-accounts";

  let { serverId, logins }: { serverId: string; logins: readonly string[] } = $props();
  let target = $state("");
  let targetLogin = $state("");

  const choice = $derived(hostSettingsStore.configFor(serverId)?.githubAccounts);
  const rules = $derived(choice ? githubAccountRules(choice) : []);
  const options = $derived(choice ? githubLoginOptions(logins, choice) : []);
  const ruleTarget = $derived(githubAccountRuleTarget(target));
  const addLogin = $derived(targetLogin || logins[0] || "");
  const mayEdit = $derived(hosts.get(serverId).me.may("host.admin"));
  const saving = $derived(hostSettingsStore.isSaving(serverId, "githubAccounts"));
  const error = $derived(hostSettingsStore.errorFor(serverId, "githubAccounts"));

  function save(next: GithubAccountChoice) {
    return hostSettingsStore.update(serverId, { githubAccounts: next });
  }

  async function addRule() {
    if (!choice || !ruleTarget || !addLogin) return;
    if (await save(withGithubAccountRule(choice, ruleTarget, addLogin))) target = "";
  }
</script>

{#if choice && (logins.length > 1 || rules.length > 0 || choice.account)}
  <SettingsSection label="GitHub accounts">
    <SettingsRow label="Default account" description="The gh login that Solus uses on github.com when no rule names one." disabled={!mayEdit}>
      {#snippet control()}
        <SettingsSelect
          options={[{ value: ACTIVE_GH_LOGIN, label: "Active gh login" }, ...options]}
          value={choice.account ?? ACTIVE_GH_LOGIN}
          onSelect={(login) => void save({ ...choice, account: login || undefined })}
          disabled={!mayEdit || saving}
          ariaLabel="Default GitHub account"
        />
      {/snippet}
    </SettingsRow>
    {#each rules as rule (`${rule.kind}:${rule.key}`)}
      <SettingsRow label={rule.key} description={rule.kind === "owners" ? "Each repository of this owner" : "This repository"} disabled={!mayEdit}>
        {#snippet control()}
          <div class="flex items-center gap-1">
            <SettingsSelect
              {options}
              value={rule.login}
              onSelect={(login) => void save(withGithubAccountRule(choice, rule, login))}
              disabled={!mayEdit || saving}
              ariaLabel={`GitHub account for ${rule.key}`}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground pointer-coarse:tap-area"
              disabled={!mayEdit || saving}
              aria-label={`Remove the rule for ${rule.key}`}
              onclick={() => void save(withGithubAccountRule(choice, rule, null))}
            >
              <XIcon size={16} />
            </Button>
          </div>
        {/snippet}
      </SettingsRow>
    {/each}
    {#if mayEdit && logins.length > 0}
      <SettingsRow label="Add a rule" description="Name an owner, such as your company's organization, or one owner/name repository. A repository rule wins over its owner's rule.">
        {#snippet body()}
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input bind:value={target} placeholder="owner or owner/name" aria-label="Owner or repository" onSubmit={() => void addRule()} submitOn="enter" />
            <SettingsSelect options={options.filter((option) => logins.includes(option.value))} value={addLogin} onSelect={(login) => (targetLogin = login)} ariaLabel="GitHub account for the new rule" />
            <Button class="shrink-0 pointer-coarse:min-h-11" disabled={!ruleTarget || saving} onclick={() => void addRule()}>Add</Button>
          </div>
        {/snippet}
      </SettingsRow>
    {/if}
    {#if error}<p class="px-4 pb-3 text-workspace-chrome text-destructive" role="alert">{error}</p>{/if}
  </SettingsSection>
{/if}
