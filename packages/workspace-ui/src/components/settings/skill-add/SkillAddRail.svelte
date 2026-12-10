<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronLeft, KeyRound } from "@lucide/svelte";
  import type { RemoteSkill } from "@solus/contracts/types";
  import { Button } from "../../ui/button";
  import { ListWindow } from "../skills.store.svelte";
  import type { SkillAddVerb } from "./lib/skill-add-steps";
  import type { SkillAddFlow } from "./skill-add-flow.svelte";
  import SkillField from "../skill-browser/SkillField.svelte";
  import SkillListRow from "./SkillListRow.svelte";

  interface Props {
    flow: SkillAddFlow;
    verb: SkillAddVerb;
    tokenAllowed: boolean;
    isPresent: (skill: RemoteSkill) => boolean;
    installStage: string | null;
    isLoading: boolean;
    emptyHint?: Snippet;
    onread: () => void;
    onopentoken: () => void;
    onopen: (skill: RemoteSkill) => void;
    onback: () => void;
  }

  let { flow, verb, tokenAllowed, isPresent, installStage, isLoading, emptyHint, onread, onopentoken, onopen, onback }: Props = $props();

  let field = $state<SkillField | null>(null);
  let tokenEl = $state<HTMLInputElement | null>(null);
  const search = $derived(flow.search);
  const skills = $derived(flow.skills);
  const isInstallList = $derived(flow.batch.length > 0);
  const listWindow = $derived.by(() => { void skills; return new ListWindow(); });
  const visibleSkills = $derived(isInstallList ? skills : listWindow.slice(skills));

  export function focusField() {
    field?.focus();
  }

  export function focusToken() {
    tokenEl?.focus();
  }

  function onTokenKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      onread();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      flow.closeToken();
      field?.focus();
    }
  }
</script>

{#if isInstallList}
  <p class="m-0 flex shrink-0 items-center gap-2 border-b border-(--hairline) px-3.5 py-2.5 text-chrome-dense font-medium text-muted-foreground">
    {skills.length} chosen {skills.length === 1 ? "skill" : "skills"}
    {#if flow.readWithToken}<span class="ml-auto flex items-center gap-1 font-normal"><KeyRound size={11} aria-hidden="true" />{flow.phase === "done" ? "Token not kept" : "Token · this install"}</span>{/if}
  </p>
{:else}
  {#if flow.offersPopular && !flow.isBrowsing}
    <button type="button" class="mx-2 mt-1.5 flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent px-1.5 text-left text-chrome-dense text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11"
      onclick={onback} title="Popular skills (Esc)"><ChevronLeft size={14} aria-hidden="true" />Popular skills</button>
  {/if}
  <div class={["flex shrink-0 flex-col", flow.isBrowsing ? "mx-5 border-y border-(--hairline) border-t-(--hairline-strongest)" : "border-(--hairline) px-3.5 not-last:border-b @max-[44rem]/skill-page:px-5", flow.tokenOpen && "pb-2.5"]}>
    <SkillField bind:this={field} value={flow.query} isBrowsing={flow.isBrowsing} testId="skill-add-field" label="Search skills.sh, or paste a skill source"
      placeholder={flow.isBrowsing ? "Search skills, or paste a repository, a website, or npx skills add…" : "Search skills…"} oninput={(value) => flow.setQuery(value)} onenter={onread}>
      {#snippet trailing()}
        {#if flow.readWithToken && !flow.tokenOpen}
          <span class="flex h-6 shrink-0 items-center gap-1 rounded-full bg-muted px-2 text-chrome-dense text-muted-foreground"><KeyRound size={11} aria-hidden="true" />Token</span>
        {:else if flow.namesGithub && tokenAllowed && !flow.tokenOpen}
          <Button variant="ghost" size="icon-sm" class={["shrink-0 pointer-coarse:tap-area", search.failure === "no-access" ? "text-primary" : "text-muted-foreground"]}
            onclick={onopentoken} aria-label="Add a GitHub token" title="Add a GitHub token"><KeyRound size={14} /></Button>
        {/if}
        {#if flow.query.trim() && !isLoading && search.hasSearched}
          <span class="shrink-0 pr-1.5 text-chrome-dense text-muted-foreground tabular-nums" aria-label="{search.results.length} results">{search.results.length}</span>
        {/if}
      {/snippet}
    </SkillField>
    {#if flow.tokenOpen}
      <div class="flex items-center gap-1.5">
        <label class="flex h-9 min-w-0 flex-1 cursor-text items-center gap-2 rounded-[9px] bg-(--wash-2) px-3 ring-1 ring-primary/60 focus-within:ring-2 pointer-coarse:h-11">
          <KeyRound size={13} class="shrink-0 text-primary" aria-hidden="true" />
          <input bind:this={tokenEl} bind:value={flow.token} type="password" placeholder="github_pat_…" aria-label="GitHub token"
            autocomplete="off" spellcheck="false" class="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground" onkeydown={onTokenKeydown} />
        </label>
        <Button size="sm" class="h-9 shrink-0 pointer-coarse:h-11" onclick={onread} disabled={!flow.tokenIsValid || search.searching}>Retry</Button>
      </div>
    {/if}
  </div>
{/if}

{#if isLoading}
  <div class={["flex min-h-0 flex-1 flex-col overflow-hidden [mask-image:linear-gradient(to_bottom,black_calc(100%-3rem),transparent)]", flow.isBrowsing ? "divide-y divide-(--hairline) px-5" : "px-1.5 py-1.5"]} role="status" aria-label={flow.query.trim() ? "Searching" : "Loading popular skills"}>
    {#each { length: 40 } as _, index (index)}
      <span class={["flex shrink-0 items-center", flow.isBrowsing ? "h-16 gap-4" : "h-11 gap-3 px-2.5"]}><span class="size-4 shrink-0 rounded-[4px] bg-(--wash-2)"></span><span class={["h-3 rounded-md bg-(--wash-2)", flow.isBrowsing ? (index % 2 === 0 ? "w-1/5" : "w-1/4") : index % 3 === 0 ? "w-2/5" : index % 3 === 1 ? "w-3/5" : "w-1/2"]}></span></span>
    {/each}
  </div>
{:else if visibleSkills.length > 0}
  <div class={["min-h-0 flex-1",
    flow.isBrowsing ? "overflow-y-auto overscroll-contain pr-3 pl-5 [scrollbar-gutter:stable]" : "no-scrollbar scroll-pb-6 overflow-y-auto overscroll-contain px-1.5 pt-1.5 pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)] @max-[44rem]/skill-page:px-2.5",
    (flow.selected.size > 0 || isInstallList) ? (flow.isBrowsing ? "pb-20" : "@max-[44rem]/skill-page:pb-20") : flow.isBrowsing && "pb-6"]}>
    {#if flow.offersPopular && flow.isBrowsing}
      <h3 class="m-0 pt-4 pb-1 text-chrome-dense font-medium text-muted-foreground">Popular on skills.sh</h3>
    {/if}
    <ul class={["m-0 flex list-none flex-col p-0", flow.isBrowsing ? "divide-y divide-(--hairline)" : "gap-px"]} aria-label={isInstallList ? "Chosen skills" : flow.offersPopular ? "Popular skills" : "Skills found"}>
      {#each visibleSkills as skill (skill.id)}
        <SkillListRow {skill} {verb} isBrowsing={flow.isBrowsing} isOpen={flow.shownSkill?.id === skill.id} isChosen={flow.selected.has(skill.id)} isPresent={isPresent(skill)}
          isInstallRow={isInstallList} installState={flow.rowStates.get(skill.id)} installError={flow.rowErrors.get(skill.id)} {installStage}
          onopen={() => onopen(skill)} ontoggle={(isChosen) => flow.toggle(skill, isChosen)} />
      {/each}
    </ul>
    {#if !isInstallList && listWindow.remaining(skills.length) > 0}
      <button type="button" class="mt-1 flex w-full cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent px-4 py-2.5 text-chrome-dense text-muted-foreground outline-none hover:bg-(--solus-surface-hover) hover:text-foreground focus-visible:bg-(--solus-surface-hover) focus-visible:text-foreground pointer-coarse:min-h-11"
        onclick={() => listWindow.showMore()}>Show {Math.min(ListWindow.PAGE, listWindow.remaining(skills.length))} more</button>
    {/if}
  </div>
{:else}
  {@render emptyHint?.()}
{/if}
