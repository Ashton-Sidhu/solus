<script lang="ts">
  import { onMount, tick } from "svelte";
  import { ChevronLeft, Trash2 } from "@lucide/svelte";
  import type { HostApi } from "@solus/client-core/host-api";
  import type { InstalledSkill } from "@solus/contracts/skill-types";
  import { Button } from "../../ui/button";
  import McpConfirmPopover from "../McpConfirmPopover.svelte";
  import { ListWindow, type SkillsStore } from "../skills.store.svelte";
  import SkillBrowser from "../skill-browser/SkillBrowser.svelte";
  import SkillField from "../skill-browser/SkillField.svelte";
  import SkillReaderFrame from "../skill-browser/SkillReaderFrame.svelte";
  import InstalledSkillRow from "./InstalledSkillRow.svelte";
  import { installedSkillSource, unreadText } from "./lib/installed-skill";

  interface Props {
    inventory: SkillsStore;
    api: HostApi;
    hostLabel: string;
    canRead: boolean;
    onremove: (name: string) => Promise<boolean>;
  }
  let { inventory, api, hostLabel, canRead, onremove }: Props = $props();

  let filter = $state("");
  let openPath = $state<string | null>(null);
  let removal = $state<{ skill: InstalledSkill; anchor: HTMLElement } | null>(null);
  let isConfirming = $state(false);
  let field = $state<SkillField | null>(null);
  let browser = $state<SkillBrowser | null>(null);

  const openSkill = $derived(inventory.skills.find((skill) => skill.path === openPath) ?? null);
  const isBrowsing = $derived(openSkill === null);
  const matchingSkills = $derived(inventory.matching(filter));
  const listWindow = $derived.by(() => { void filter; return new ListWindow(); });
  const visibleSkills = $derived(listWindow.slice(matchingSkills));
  const isLoadingFirst = $derived(!inventory.loaded && !inventory.error);
  const isEmpty = $derived(inventory.loaded && inventory.skills.length === 0);
  const isRemoveDisabled = $derived(inventory.busy !== null || inventory.error !== "" || inventory.loading);

  const notice = $derived.by(() => {
    if (!openSkill) return null;
    if (!canRead) return { text: `Update Solus on ${hostLabel} to read skills here.` };
    const state = inventory.texts.stateOf(openSkill.path);
    if (state.kind !== "failed") return null;
    return { text: unreadText(openSkill, state.reason, hostLabel), action: { label: "Try again", run: retryRead } };
  });

  $effect(() => {
    const path = openSkill?.path;
    const targetApi = api;
    if (!path || !canRead || inventory.texts.has(path)) return;
    const timer = setTimeout(() => void inventory.texts.load(path, () => targetApi.skillsRead(path)), 80);
    return () => clearTimeout(timer);
  });

  onMount(() => field?.focus());

  function retryRead() {
    const path = openPath;
    if (path) void inventory.texts.retry(path, () => api.skillsRead(path));
  }

  async function open(skill: InstalledSkill) {
    openPath = skill.path;
    await tick();
    browser?.showOpenSkill(skill.path);
  }

  async function close() {
    const path = openPath;
    openPath = null;
    await tick();
    if (path) browser?.focusSkill(path);
  }

  function askRemove(skill: InstalledSkill, anchor: HTMLElement) {
    inventory.errors.delete(skill.name);
    removal = { skill, anchor };
    isConfirming = true;
  }

  async function remove() {
    if (!removal) return;
    if (!await onremove(removal.skill.name)) return;
    isConfirming = false;
    await tick();
    field?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.key !== "Escape" || isBrowsing) return;
    event.preventDefault();
    event.stopPropagation();
    void close();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={["@container/skill-page", !isBrowsing && "visible absolute inset-x-0 top-12 bottom-0 z-2 flex flex-col bg-background"]} data-settings-cover={isBrowsing ? undefined : ""} {onkeydown}>
  <SkillBrowser bind:this={browser} {isBrowsing} isReaderOpen={!isBrowsing} isFilled={!isBrowsing} isRailFilled onfollow={(path) => { openPath = path; }}>
    {#snippet rail()}
      {#if !isBrowsing}
        <button type="button" class="mx-2 mt-1.5 flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent px-1.5 text-left text-chrome-dense text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11"
          onclick={() => void close()} title="Installed skills (Esc)"><ChevronLeft size={14} aria-hidden="true" />Installed skills</button>
      {/if}
      {#if !isEmpty}
        <div class={["shrink-0", isBrowsing ? "border-y border-(--hairline) border-t-(--hairline-strongest)" : "border-(--hairline) px-3.5 not-last:border-b @max-[44rem]/skill-page:px-5"]}>
          <SkillField bind:this={field} value={filter} {isBrowsing} testId="installed-skills-filter" label="Filter installed skills" placeholder="Filter installed skills…" oninput={(value) => { filter = value; }} />
        </div>
      {/if}
      {#if inventory.error}
        <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 {isBrowsing ? 'py-3' : 'px-3.5 py-3'}">
          <p role="alert" class="m-0 text-workspace-chrome text-(--solus-status-error)">{inventory.error}</p>
          <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => inventory.load(api)} disabled={inventory.loading}>Try again</Button>
        </div>
      {/if}
      {#if isLoadingFirst}
        <div class="flex flex-col divide-y divide-(--hairline)" role="status" aria-label="Loading installed skills">
          {#each { length: 6 } as _, index (index)}
            <span class="flex h-16 shrink-0 flex-col justify-center gap-2.5">
              <span class={["h-3 rounded-md bg-(--wash-2)", index % 3 === 0 ? "w-1/6" : index % 3 === 1 ? "w-1/4" : "w-1/5"]}></span>
              <span class="h-2.5 w-1/8 rounded-md bg-(--wash-2)"></span>
            </span>
          {/each}
        </div>
      {:else if isEmpty}
        <div class="flex flex-col items-center gap-1.5 border-t border-(--hairline-strongest) px-8 py-12 text-center" role="status">
          <p class="m-0 text-sm font-medium text-foreground">No skills on {hostLabel} yet</p>
          <p class="m-0 max-w-sm text-pretty text-[13px] leading-5 text-muted-foreground">Use Add skill to install one from skills.sh, GitHub, or a website.</p>
        </div>
      {:else if visibleSkills.length > 0}
        <div class={["min-h-0 flex-1", !isBrowsing && "no-scrollbar scroll-pb-6 overflow-y-auto overscroll-contain px-1.5 pt-1.5 pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)] @max-[44rem]/skill-page:px-2.5"]}>
          <ul class={["m-0 flex list-none flex-col p-0", isBrowsing ? "divide-y divide-(--hairline)" : "gap-px"]} aria-label="Installed skills">
            {#each visibleSkills as skill (skill.path)}
              <InstalledSkillRow {skill} {isBrowsing} isOpen={skill.path === openPath} isRemoving={inventory.busy === skill.name}
                isDisabled={isRemoveDisabled} error={inventory.errors.get(skill.name)} onopen={() => void open(skill)} onremove={(anchor) => askRemove(skill, anchor)} />
            {/each}
          </ul>
          {#if listWindow.remaining(matchingSkills.length) > 0}
            <button type="button" class="mt-1 flex w-full cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent px-4 py-2.5 text-chrome-dense text-muted-foreground outline-none hover:bg-(--solus-surface-hover) hover:text-foreground focus-visible:bg-(--solus-surface-hover) focus-visible:text-foreground pointer-coarse:min-h-11"
              onclick={() => listWindow.showMore()}>Show {Math.min(ListWindow.PAGE, listWindow.remaining(matchingSkills.length))} more</button>
          {/if}
        </div>
      {:else if inventory.loaded}
        <p class={["m-0 text-[13px] leading-5 text-muted-foreground", isBrowsing ? "py-8 text-center" : "px-3.5 py-4"]} role="status">No installed skills match “{filter.trim()}”.</p>
      {/if}
    {/snippet}
    {#snippet reader()}
      {#if openSkill}
        {@const skill = openSkill}
        <SkillReaderFrame skillId={skill.path} name={skill.name} preview={inventory.texts.stateOf(skill.path)} {notice} source={installedSkillSource(skill)} backLabel="Installed skills" onback={() => void close()}>
          {#snippet action()}
            <Button variant="ghost" size="sm" class="mx-1 rounded-full text-muted-foreground hover:text-destructive pointer-coarse:min-h-11" disabled={isRemoveDisabled}
              onclick={(event) => askRemove(skill, event.currentTarget)}><Trash2 size={14} />{inventory.busy === skill.name ? "Removing…" : "Remove"}</Button>
          {/snippet}
          {#snippet facts()}
            <p class="m-0 text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">{skill.source ?? "Local"} · {skill.path}</p>
            <p class="m-0 text-pretty text-[13px] leading-5 text-muted-foreground">Installed for {skill.agents.join(", ")}</p>
            {#if inventory.errors.get(skill.name)}
              <p class="m-0 text-[13px] leading-5 text-(--solus-status-error)" role="alert">{inventory.errors.get(skill.name)}</p>
            {/if}
          {/snippet}
        </SkillReaderFrame>
      {/if}
    {/snippet}
  </SkillBrowser>
</div>

{#if inventory.skills.length > 0}
  <p class="m-0 text-pretty text-chrome-dense text-muted-foreground">Available in every project on {hostLabel}. Open a skill to see its agents.</p>
{/if}

{#if removal}
  <McpConfirmPopover
    bind:open={isConfirming}
    anchor={removal.anchor}
    title="Remove {removal.skill.name}?"
    text="This removes it from all agents and projects on {hostLabel}. The files in {removal.skill.path} may be deleted."
    action="Remove skill"
    busyAction="Removing…"
    isBusy={inventory.busy === removal.skill.name}
    error={inventory.errors.get(removal.skill.name) ?? ""}
    onConfirm={() => void remove()}
  />
{/if}
