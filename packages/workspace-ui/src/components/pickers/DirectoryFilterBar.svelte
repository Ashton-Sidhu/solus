<script lang="ts">
  import {
    Eye as EyeIcon,
    EyeOff as EyeSlashIcon,
    FolderPlus as FolderPlusIcon,
    Search as MagnifyingGlassIcon,
  } from "@lucide/svelte";
  import { formatComboText } from "../../lib/keybindings/match";
  import { Input } from "../ui/input";
  import {
    FILTER_CHIP,
    FILTER_CHIP_OFF,
    FILTER_CHIP_ON,
    FILTER_SEARCH_FIELD,
    FILTER_SEARCH_ICON,
    FILTER_SEARCH_INPUT,
    FILTER_SORT_CHIP,
  } from "../ui/list-page/filter-styles";

  interface Props {
    inputEl: HTMLInputElement | HTMLTextAreaElement | null;
    value: string;
    placeholder: string;
    willCreate: boolean;
    showHidden: boolean;
    canCreateFolder: boolean;
    listExpanded: boolean;
    activeDescendant: string | undefined;
    onInput: (value: string) => void;
    onToggleHidden: () => void;
    onNewFolder: () => void;
  }

  let {
    inputEl = $bindable(),
    value,
    placeholder,
    willCreate,
    showHidden,
    canCreateFolder,
    listExpanded,
    activeDescendant,
    onInput,
    onToggleHidden,
    onNewFolder,
  }: Props = $props();
</script>

<div class="flex shrink-0 items-center gap-2 px-4 pt-2 text-workspace-chrome">
  <div class="{FILTER_SEARCH_FIELD} pointer-coarse:h-11">
    {#if willCreate}
      <FolderPlusIcon size={14} class="shrink-0 text-primary" />
    {:else}
      <MagnifyingGlassIcon size={14} class={FILTER_SEARCH_ICON} />
    {/if}
    <Input
      bind:ref={inputEl}
      {value}
      type="text"
      bare
      class={FILTER_SEARCH_INPUT}
      {placeholder}
      spellcheck={false}
      autocomplete="off"
      autocapitalize="off"
      dictation={false}
      role="combobox"
      aria-label="Folder path"
      aria-autocomplete="list"
      aria-controls="directory-picker-list"
      aria-expanded={listExpanded}
      aria-activedescendant={activeDescendant}
      oninput={(e) => onInput(e.currentTarget.value)}
    />
  </div>
  <button
    type="button"
    tabindex={-1}
    class="{FILTER_CHIP} {showHidden ? FILTER_CHIP_ON : `${FILTER_CHIP_OFF} hover:bg-[var(--wash-2)] hover:text-foreground`} pointer-coarse:h-11"
    onmousedown={(e) => e.preventDefault()}
    onclick={onToggleHidden}
    title={showHidden ? "Hide hidden folders" : "Show hidden folders"}
    aria-label={showHidden ? "Hide hidden folders" : "Show hidden folders"}
    aria-pressed={showHidden}
  >
    {#if showHidden}<EyeIcon size={14} />{:else}<EyeSlashIcon size={14} />{/if}
    <span class="@max-[30rem]/picker:hidden">Hidden</span>
  </button>
  <button
    type="button"
    class="{FILTER_SORT_CHIP} outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) disabled:pointer-events-none disabled:opacity-50 pointer-coarse:h-11"
    disabled={!canCreateFolder}
    onmousedown={(e) => e.preventDefault()}
    onclick={onNewFolder}
    title={`New folder (${formatComboText({ alt: true, code: "KeyN" })})`}
    aria-label="New folder"
  >
    <FolderPlusIcon size={14} />
    <span class="@max-[30rem]/picker:hidden">New folder</span>
  </button>
</div>
