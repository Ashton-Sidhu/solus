<script lang="ts">
  /**
   * Add skills (docs/skills.md): one field for every source, a horizontal
   * timeline for Source → Choose → Install, one card with the field and the
   * skills, and callouts under it. Settings installs on a host; the agent
   * profile adds references that each host installs.
   */
  import { tick } from "svelte";
  import { CircleCheck, CircleDashed, CircleX, ExternalLink, KeyRound, Search } from "@lucide/svelte";
  import type { HostApi } from "@solus/client-core/host-api";
  import { localApi } from "@solus/client-core/local-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { skillProgressLabel } from "@solus/client-core/skill-progress";
  import type { SkillProgressEvent } from "@solus/contracts/skill-types";
  import type { RemoteSkill } from "@solus/contracts/types";
  import { Button } from "../../ui/button";
  import { Checkbox } from "../../ui/checkbox";
  import DotMatrix from "../../ui/DotMatrix.svelte";
  import { Input } from "../../ui/input";
  import MarkdownAlert from "../../ui/MarkdownAlert.svelte";
  import { RowCard } from "../../ui/row-card";
  import { TimelineStep } from "../../ui/timeline";
  import SettingsSection from "../SettingsSection.svelte";
  import { ListWindow, SkillSearch } from "../skills.store.svelte";
  import { nameConflicts, skillAddSteps, skillRowDetail, type SkillAddVerb } from "./lib/skill-add-steps";
  import type { SkillAddFlow } from "./skill-add-flow.svelte";

  interface Props {
    flow: SkillAddFlow;
    /** The host that searches and reads sources; null with none connected. */
    serverId: string | null;
    api: HostApi | null;
    canReadSources: boolean;
    verb: SkillAddVerb;
    /** Who the skills reach, for the Install step: a host's name, or "Your profile". */
    audience: string;
    description: string;
    /** Only a host that installs now can use a token; the profile's hosts install later, without it. */
    tokenAllowed: boolean;
    /** Already installed or in the profile, from the same source. */
    isPresent: (skill: RemoteSkill) => boolean;
    /** What is installed or in the profile, by name and source, for name clashes. */
    present: readonly { name: string; source: string | null }[];
    /** Installs or adds one skill; null when it did, else why not. */
    installOne: (skill: RemoteSkill, githubToken: string | undefined) => Promise<string | null>;
    /** The host's stage for the skill that installs now; absent for the profile. */
    installProgress?: SkillProgressEvent | null;
    doneNote: string;
    oninstalled?: () => void;
    onclose: () => void;
  }

  let {
    flow, serverId, api, canReadSources, verb, audience, description, tokenAllowed,
    isPresent, present, installOne, installProgress = null, doneNote, oninstalled, onclose,
  }: Props = $props();

  let fieldEl = $state<HTMLInputElement | null>(null);
  let tokenEl = $state<HTMLInputElement | null>(null);
  const search = $derived(flow.search);
  const phase = $derived(flow.phase);
  const selected = $derived(flow.selectedSkills);
  const steps = $derived(skillAddSteps({
    phase,
    verb,
    reading: search.searching,
    source: search.source,
    failure: search.failure,
    isEmpty: search.hasSearched && search.results.length === 0,
    waitingForToken: flow.waitingForToken,
    progress: search.progress,
    resultCount: search.results.length,
    selected,
    rows: flow.batch.map((skill) => flow.rowStates.get(skill.id) ?? "queued"),
    audience,
  }));
  const conflicts = $derived(phase === "choose" ? nameConflicts(selected, present) : []);
  // Paging restarts when the results change.
  const resultsWindow = $derived.by(() => { void search.results; return new ListWindow(); });
  const visibleResults = $derived(resultsWindow.slice(search.results));
  const failedCount = $derived(flow.batch.filter((skill) => flow.rowStates.get(skill.id) === "failed").length);

  // A source is cloned or fetched: wait for a longer pause so a half-typed name is not read.
  // With the token field open, the source is read only on Retry.
  $effect(() => {
    const query = flow.query;
    const targetApi = api;
    const readsSources = canReadSources;
    const targetServerId = serverId;
    if (!targetApi || !targetServerId || !query.trim() || flow.tokenOpen) return;
    const timer = setTimeout(() => {
      void flow.read(targetApi, { canReadSources: readsSources, events: serverConnections.eventsFor(targetServerId) });
    }, SkillSearch.namesSource(query) ? 600 : 350);
    return () => clearTimeout(timer);
  });

  export function focus() {
    fieldEl?.focus();
  }

  function readNow() {
    if (!api || !serverId || !flow.query.trim() || search.searching) return;
    void flow.read(api, { canReadSources, events: serverConnections.eventsFor(serverId) });
  }

  async function openToken() {
    flow.openToken();
    await tick();
    tokenEl?.focus();
  }

  async function install() {
    if (selected.length === 0) return;
    await flow.install(installOne);
    if (flow.batch.some((skill) => flow.rowStates.get(skill.id) === "done")) oninstalled?.();
  }

  async function addMore() {
    flow.reset();
    await tick();
    fieldEl?.focus();
  }

  async function readRepository(repo: string) {
    flow.setQuery(repo);
    readNow();
    await tick();
    fieldEl?.focus();
  }

  function onFieldKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); onclose(); }
    else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void install(); }
    else if (event.key === "Enter") { event.preventDefault(); readNow(); }
  }
  const stage = $derived(installProgress ? skillProgressLabel(installProgress) : null);
</script>

{#snippet installButton()}
  <Button size="sm" class="ml-2 shrink-0 pointer-coarse:min-h-11" onclick={install} disabled={selected.length === 0}
    title="{verb} the chosen skills (⌘↵)" data-testid="skill-add-install">{verb} {selected.length}</Button>
{/snippet}

{#snippet note(text: string, action?: { label: string; run: () => void })}
  <p class="m-0">{text}{#if action}{" "}<button type="button" class="cursor-pointer font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none" onclick={action.run}>{action.label}</button>{/if}</p>
{/snippet}

<SettingsSection label="Add skills" {description} plain>
  {#snippet action()}
    <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" onclick={onclose}>Done</Button>
  {/snippet}
  <div class="flex flex-col gap-4">
    <ol class="m-0 flex list-none items-start gap-3 p-0 text-workspace-chrome" aria-label="Steps">
      {#each steps as step, index (index)}
        <TimelineStep layout="row" entry={step.state} copy={step.copy} isLast={index === steps.length - 1} progress={step.progress}
          trailing={index === steps.length - 1 && phase === "choose" ? installButton : undefined} />
      {/each}
    </ol>

    <RowCard>
      <div class="flex min-h-12 items-center gap-3 py-1.5 pr-2.5 pl-4">
        <Search size={15} class="shrink-0 text-muted-foreground" aria-hidden="true" />
        <Input bare bind:ref={fieldEl} value={flow.query} oninput={(event) => flow.setQuery(event.currentTarget.value)} onkeydown={onFieldKeydown}
          class="min-w-0 flex-1 text-workspace-chrome" placeholder="Search skills.sh, or paste a repo, a website, or npx skills add…"
          aria-label="Search skills.sh, or paste a skill source" autocomplete="off" spellcheck={false} data-testid="skill-add-field" />
        {#if flow.tokenOpen}
          <span class="h-5 w-px shrink-0 bg-border" aria-hidden="true"></span>
          <label class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted/60 px-2.5 ring-1 ring-primary/70 focus-within:ring-2">
            <KeyRound size={13} class="shrink-0 text-primary" aria-hidden="true" />
            <input bind:this={tokenEl} bind:value={flow.token} type="password" placeholder="github_pat_…" aria-label="GitHub token"
              autocomplete="off" spellcheck="false" class="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground"
              onkeydown={(event) => { if (event.key === "Enter") { event.preventDefault(); readNow(); } else if (event.key === "Escape") { event.preventDefault(); flow.closeToken(); fieldEl?.focus(); } }} />
          </label>
          <Button size="sm" class="shrink-0 pointer-coarse:min-h-11" onclick={readNow} disabled={!flow.tokenIsValid || search.searching}>Retry</Button>
        {:else if flow.readWithToken && phase !== "source"}
          <span class="flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs text-muted-foreground">
            <KeyRound size={12} aria-hidden="true" />{phase === "done" ? "Token not kept" : "Token · this install"}
          </span>
        {:else if flow.namesGithub && tokenAllowed}
          <Button variant="ghost" size="icon-sm"
            class={["shrink-0 pointer-coarse:tap-area", search.failure === "no-access" ? "bg-primary/10 text-primary ring-1 ring-primary/60" : "text-muted-foreground"]}
            onclick={openToken} aria-label="Add a GitHub token" title="Add a GitHub token">
            <KeyRound size={15} />
          </Button>
        {:else if phase !== "source" && !search.source}
          <span class="shrink-0 pr-1.5 text-xs text-muted-foreground">skills.sh</span>
        {/if}
      </div>

      {#if phase === "choose"}
        {#each visibleResults as skill (skill.id)}
          {@const isChosen = flow.selected.has(skill.id)}
          <div class="group flex min-h-15 items-center gap-3.5 px-4 py-2.5" data-testid="skill-row">
            <span class="flex size-4 shrink-0 items-center justify-center">
              {#if isPresent(skill)}
                <span data-testid="skill-present"><CircleCheck size={16} strokeWidth={2.25} class="text-(--solus-status-complete)" aria-label={verb === "Install" ? "Installed" : "In your profile"} /></span>
              {:else}
                <Checkbox checked={isChosen} onCheckedChange={(value) => flow.toggle(skill, value === true)} aria-label="Choose {skill.name}" />
              {/if}
            </span>
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="truncate font-medium text-foreground">{skill.name}</span>
              <span class="truncate text-xs text-muted-foreground">
                {#if skill.description}{skill.description}{:else}<span class="font-mono text-[0.95em]">{skill.repo}</span>{#if skill.installs} · {skill.installs} installs{/if}{/if}{#if isPresent(skill)} · {verb === "Install" ? "Installed" : "In your profile"}{/if}
              </span>
            </div>
            {#if !search.source && canReadSources}
              <button type="button" class="shrink-0 cursor-pointer text-xs font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100 hover:underline focus-visible:opacity-100 focus-visible:underline focus-visible:outline-none pointer-coarse:opacity-100"
                onclick={() => readRepository(skill.repo)}>All from this repo</button>
            {/if}
            <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground pointer-coarse:tap-area" onclick={() => localApi.openExternal(skill.url)}
              aria-label="Open {skill.name} at its source" title="Open at its source">
              <ExternalLink size={14} />
            </Button>
          </div>
        {/each}
        {#if resultsWindow.remaining(search.results.length) > 0}
          <button type="button" class="flex w-full cursor-pointer items-center justify-center gap-1.5 px-4 py-3 text-workspace-chrome text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground focus-visible:outline-none pointer-coarse:min-h-11"
            onclick={() => resultsWindow.showMore()}>Show {Math.min(ListWindow.PAGE, resultsWindow.remaining(search.results.length))} more</button>
        {/if}
      {:else if phase === "install" || phase === "done"}
        {#each flow.batch as skill (skill.id)}
          {@const state = flow.rowStates.get(skill.id)}
          <div class="flex min-h-15 items-center gap-3.5 px-4 py-2.5" data-testid="skill-install-row" data-state={state}>
            <span class="flex size-4 shrink-0 items-center justify-center" role="img"
              aria-label={state === "working" ? "Working" : state === "done" ? "Done" : state === "failed" ? "Failed" : "Waiting"}>
              {#if state === "working"}
                <span class="text-(--solus-status-working)"><DotMatrix mark="working" /></span>
              {:else if state === "done"}
                <CircleCheck size={16} strokeWidth={2.25} class="text-(--solus-status-complete)" />
              {:else if state === "failed"}
                <CircleX size={16} strokeWidth={2.25} class="text-destructive" />
              {:else}
                <CircleDashed size={16} strokeWidth={2.25} class="text-muted-foreground" />
              {/if}
            </span>
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="truncate font-medium text-foreground">{skill.name}</span>
              <span class={["text-xs", state === "failed" ? "break-words text-destructive" : "truncate text-muted-foreground"]}>{skillRowDetail(skill, state, verb, flow.rowErrors.get(skill.id), stage)}</span>
            </div>
          </div>
        {/each}
      {/if}
    </RowCard>

    {#if phase === "source" && !flow.query.trim()}
      {#snippet sourcesNote()}
        <p class="m-0">Type to search skills.sh. To read a source, paste <code>owner/repo</code>, a GitHub URL, a website such as <code>https://fframes.studio</code>, or a copied <code>npx skills add</code> command.</p>
      {/snippet}
      <MarkdownAlert alertType="note" content={sourcesNote} />
    {/if}

    {#if search.error && !search.searching}
      {#snippet errorBody()}
        {#if search.failure === "no-access" && flow.namesGithub && tokenAllowed && !flow.tokenOpen}
          {@render note(search.error, { label: "Add a token", run: () => void openToken() })}
        {:else if search.failure === "no-access" && !tokenAllowed}
          {@render note(`${search.error} The agent profile cannot carry a token: each host must be able to read the repository.`)}
        {:else}
          {@render note(search.error, { label: "Retry", run: readNow })}
        {/if}
      {/snippet}
      <div role="alert"><MarkdownAlert alertType="error" content={errorBody} /></div>
    {/if}

    {#if flow.tokenOpen && !search.error}
      {#snippet tokenNote()}
        {@render note("The host uses the token for this read and install only, and does not keep it. It needs Contents: read on the repository.")}
      {/snippet}
      <MarkdownAlert alertType="note" content={tokenNote} />
    {/if}

    {#if search.hasSearched && search.results.length === 0 && !search.searching}
      {#snippet emptyNote()}
        {@render note(search.source ? `No skills found in ${search.source}.` : `No skills on skills.sh match “${flow.query.trim()}”.`)}
      {/snippet}
      <MarkdownAlert alertType="note" content={emptyNote} />
    {/if}

    {#if conflicts.length > 0}
      {#snippet conflictWarning()}
        {#each conflicts as conflict (conflict.skill.id)}
          <p class="m-0"><code>{conflict.skill.name}</code> is already {verb === "Install" ? "installed" : "in your profile"}{conflict.installedFrom ? " from " : ""}{#if conflict.installedFrom}<code>{conflict.installedFrom}</code>{/if}. Choosing this one replaces it for every agent.</p>
        {/each}
      {/snippet}
      <MarkdownAlert alertType="warning" content={conflictWarning} />
    {/if}

    {#if phase === "done"}
      {#snippet doneBody()}
        {@render note(failedCount > 0 ? `${failedCount} could not be ${verb === "Install" ? "installed" : "added"}; the rows say why. ${doneNote}` : doneNote, { label: "Add more", run: () => void addMore() })}
      {/snippet}
      <MarkdownAlert alertType={failedCount > 0 ? "warning" : "note"} content={doneBody} />
    {/if}
  </div>
</SettingsSection>
