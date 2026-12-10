<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { HostApi } from "@solus/client-core/host-api";
  import { localApi } from "@solus/client-core/local-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { skillProgressLabel } from "@solus/client-core/skill-progress";
  import type { SkillProgressEvent } from "@solus/contracts/skill-types";
  import type { RemoteSkill } from "@solus/contracts/types";
  import { Button } from "../../ui/button";
  import { TimelineStep } from "../../ui/timeline";
  import { SkillSearch } from "../skills.store.svelte";
  import { nameConflicts, skillAddSteps, type SkillAddVerb } from "./lib/skill-add-steps";
  import { skillReaderNotice, type SkillReaderAction } from "@solus/client-core/skill-reader-notice";
  import type { SkillAddFlow } from "./skill-add-flow.svelte";
  import SkillAddBar from "./SkillAddBar.svelte";
  import SkillAddRail from "./SkillAddRail.svelte";
  import SkillReader from "./SkillReader.svelte";
  import SkillBrowser from "../skill-browser/SkillBrowser.svelte";

  interface Props {
    flow: SkillAddFlow;
    serverId: string | null;
    api: HostApi | null;
    hostLabel: string;
    canReadSources: boolean;
    canPreview: boolean;
    verb: SkillAddVerb;
    audience: string;
    description: string;
    tokenAllowed: boolean;
    isPresent: (skill: RemoteSkill) => boolean;
    present: readonly { name: string; source: string | null }[];
    installOne: (skill: RemoteSkill, githubToken: string | undefined) => Promise<string | null>;
    installProgress?: SkillProgressEvent | null;
    doneNote: string;
    oninstalled?: () => void;
    onclose: () => void;
  }

  let {
    flow, serverId, api, hostLabel, canReadSources, canPreview, verb, audience, description, tokenAllowed,
    isPresent, present, installOne, installProgress = null, doneNote, oninstalled, onclose,
  }: Props = $props();

  let railContent = $state<SkillAddRail | null>(null);
  let browser = $state<SkillBrowser | null>(null);
  const search = $derived(flow.search);
  const phase = $derived(flow.phase);
  const selected = $derived(flow.selectedSkills);
  const steps = $derived(skillAddSteps({
    phase,
    verb,
    reading: search.searching,
    source: search.source,
    isPopular: flow.offersPopular,
    failure: search.failure,
    isEmpty: search.hasSearched && search.results.length === 0,
    waitingForToken: flow.waitingForToken,
    progress: search.progress,
    resultCount: search.results.length,
    selected,
    rows: flow.batch.map((skill) => flow.rowStates.get(skill.id) ?? "queued"),
    audience,
  }));
  const shown = $derived(flow.shownSkill);
  const preview = $derived(shown ? flow.previews.stateOf(shown.id) : null);
  const notice = $derived(shown && preview ? skillReaderNotice(shown, preview.kind === "failed" ? preview.reason : null, { hostLabel, canPreview, tokenAllowed, verb: verb === "Install" ? "install" : "add" }) : null);
  const conflictsOfSelection = $derived(phase === "choose" ? nameConflicts(selected, present) : []);
  const countOf = (state: "done" | "failed") => flow.batch.filter((skill) => flow.rowStates.get(skill.id) === state).length;
  const isPopularLoading = $derived(canPreview && api !== null && (flow.popular.status === "idle" || flow.popular.status === "loading"));
  const isListLoading = $derived.by(() => {
    if (flow.batch.length > 0 || !api) return false;
    if (!flow.query.trim()) return isPopularLoading;
    return search.searching || (!search.hasSearched && !search.error && !flow.tokenOpen);
  });
  const isFieldOnly = $derived(flow.isBrowsing && !isPopularLoading && !flow.offersPopular);
  const hasBar = $derived(phase === "install" || phase === "done" || selected.length > 0);
  const isEmptyResult = $derived(search.hasSearched && search.results.length === 0);
  const backLabel = $derived(flow.batch.length > 0 ? "Chosen skills" : flow.offersPopular ? "Popular skills" : `${search.results.length} ${search.results.length === 1 ? "result" : "results"}`);

  $effect(() => {
    const targetApi = api;
    if (targetApi && canPreview) untrack(() => void flow.popular.load(targetApi));
  });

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

  $effect(() => {
    const skill = shown;
    const targetApi = api;
    if (!skill || !targetApi || !canPreview) return;
    const timer = setTimeout(() => void flow.previews.load(skill.id, () => targetApi.skillsPreview(skill.id, skill.url, flow.tokenFor(skill))), 80);
    return () => clearTimeout(timer);
  });

  export function focus() {
    railContent?.focusField();
  }

  function readNow() {
    if (!api || !serverId || !flow.query.trim() || search.searching) return;
    void flow.read(api, { canReadSources, events: serverConnections.eventsFor(serverId) });
  }

  async function openToken(repo?: string) {
    if (repo && flow.query.trim() !== repo) flow.setQuery(repo);
    flow.openToken();
    await tick();
    railContent?.focusToken();
  }

  async function install() {
    if (selected.length === 0) return;
    await flow.install(installOne);
    if (countOf("done") > 0) oninstalled?.();
  }

  async function retryInstall(skill: RemoteSkill) {
    await flow.retry(skill, installOne);
    if (flow.rowStates.get(skill.id) === "done") oninstalled?.();
  }

  async function addMore() {
    flow.reset();
    await tick();
    railContent?.focusField();
  }

  async function readRepository(repo: string) {
    flow.setQuery(repo);
    readNow();
    await tick();
    railContent?.focusField();
  }

  async function openSkill(skill: RemoteSkill) {
    flow.open(skill);
    await tick();
    browser?.showOpenSkill(skill.id);
  }

  async function closeSkill() {
    const skillId = flow.openSkillId;
    flow.closeSkill();
    await tick();
    if (skillId) browser?.focusSkill(skillId);
  }

  function onReaderAction(skill: RemoteSkill, action: SkillReaderAction) {
    if (action === "open-source") void localApi.openExternal(skill.url);
    else if (action === "add-token") void openToken(skill.repo);
    else if (api) {
      const targetApi = api;
      void flow.previews.retry(skill.id, () => targetApi.skillsPreview(skill.id, skill.url, flow.tokenFor(skill)));
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (phase === "choose") void install();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (flow.openSkillId !== null && (flow.offersPopular || !browser?.isRailVisible())) void closeSkill();
      else onclose();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="visible absolute inset-x-0 top-12 bottom-0 z-2 flex flex-col bg-background @container/skill-page" aria-label="Add skills" data-settings-cover {onkeydown}>
  <header class="flex shrink-0 flex-wrap items-start gap-x-10 gap-y-3 px-5 pt-2 pb-5">
    <h2 class="m-0 text-[1.09375rem] leading-5 font-semibold tracking-[-0.015em] text-foreground">Add skills</h2>
    <ol class="m-0 flex min-w-0 flex-1 list-none items-start gap-3 p-0 text-workspace-chrome @max-[44rem]/skill-page:order-last @max-[44rem]/skill-page:basis-full" aria-label="Steps">
      {#each steps as step, index (index)}
        <TimelineStep layout="row" entry={step.state} copy={step.copy} isLast={index === steps.length - 1} progress={step.progress}
          class="@max-[44rem]/skill-page:[&_.text-xs]:hidden" />
      {/each}
    </ol>
    <Button variant="ghost" size="sm" class="-mt-1 -mr-2 text-muted-foreground @max-[44rem]/skill-page:ml-auto pointer-coarse:min-h-11" onclick={onclose}>Close</Button>
  </header>

  {#if flow.isBrowsing}
    <p class="m-0 shrink-0 px-5 pb-3 text-pretty text-[13px] leading-[1.45] text-muted-foreground">{description}</p>
  {/if}

  <SkillBrowser bind:this={browser} isBrowsing={flow.isBrowsing} isReaderOpen={flow.openSkillId !== null} isFilled isRailFilled={shown !== null || flow.isBrowsing || isListLoading}
    bar={hasBar ? bar : undefined} onfollow={(skillId) => { flow.openSkillId = skillId; }}>
    {#snippet rail()}
      <SkillAddRail bind:this={railContent} {flow} {verb} {tokenAllowed} {isPresent} isLoading={isListLoading} installStage={installProgress ? skillProgressLabel(installProgress) : null}
        emptyHint={isFieldOnly ? sourcesHint : undefined} onread={readNow} onopentoken={() => void openToken()} onopen={(skill) => void openSkill(skill)} onback={() => void closeSkill()} />
    {/snippet}
    {#snippet reader()}
      {#if shown && preview}
        <SkillReader skill={shown} {preview} {notice} {verb} isPresent={isPresent(shown)} isChosen={flow.selected.has(shown.id)}
          conflict={nameConflicts([shown], present)[0]} installState={flow.rowStates.get(shown.id)} installError={flow.rowErrors.get(shown.id)} {doneNote} {backLabel}
          hasRepositoryLink={canReadSources && !search.source && flow.batch.length === 0 && shown.repo.includes("/")}
          ontoggle={(isChosen) => flow.toggle(shown, isChosen)} onaction={(action) => onReaderAction(shown, action)}
          onreadrepository={() => void readRepository(shown.repo)} onretryinstall={() => void retryInstall(shown)} onback={() => void closeSkill()} />
      {:else if !api}
        <div class="flex h-full items-center justify-center px-8 text-center" role="status">
          <p class="m-0 text-sm text-muted-foreground">Connect a host to search skills.sh or read a source.</p>
        </div>
      {:else if search.error && !search.searching}
        <div class="flex h-full flex-col items-center justify-center gap-3 px-8 text-center" role="alert">
          <p class="m-0 max-w-sm text-pretty text-sm leading-5.5 text-muted-foreground">{search.error}{#if search.failure === "no-access" && !tokenAllowed}{" "}The agent profile cannot carry a token: each host must be able to read the repository.{/if}</p>
          {#if search.failure === "no-access" && flow.namesGithub && tokenAllowed}
            {#if flow.tokenOpen}{@render tokenNote()}{:else}<Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void openToken()}>Add a token</Button>{/if}
          {:else}
            <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={readNow}>Try again</Button>
          {/if}
        </div>
      {:else if flow.tokenOpen && !search.searching}
        <div class="flex h-full items-center justify-center px-8 text-center">{@render tokenNote()}</div>
      {:else if isEmptyResult && !search.searching}
        <div class="flex h-full flex-col items-center justify-center gap-1.5 px-8 text-center" role="status">
          <p class="m-0 text-sm font-medium text-foreground">{search.source ? `No skills found in ${search.source}` : `No skills on skills.sh match “${flow.query.trim()}”`}</p>
          {#if !search.source}<p class="m-0 max-w-sm text-pretty text-[13px] leading-5 text-muted-foreground">Try fewer words. If you know the repository, paste owner/repo to see every skill in it.</p>{/if}
        </div>
      {/if}
    {/snippet}
  </SkillBrowser>
</section>

{#snippet bar()}
  <SkillAddBar {phase} {verb} selectedCount={selected.length} replacedCount={conflictsOfSelection.length} batchCount={flow.batch.length}
    doneCount={countOf("done")} failedCount={countOf("failed")} onclear={() => { flow.clearSelection(); railContent?.focusField(); }} oninstall={() => void install()}
    onaddmore={() => void addMore()} {onclose} />
{/snippet}

{#snippet sourcesHint()}
  <p class="m-0 px-5 pt-4 text-pretty text-[13px] leading-5 text-muted-foreground">Search skills.sh by name. To see every skill of one source, paste a repository such as <code>owner/repo</code>, a website, or a copied <code>npx skills add</code> command.</p>
{/snippet}

{#snippet tokenNote()}
  <p class="m-0 max-w-sm text-pretty text-sm leading-5.5 text-muted-foreground">The host uses the token for this read and install only, and does not keep it. It needs Contents: read on the repository.</p>
{/snippet}
