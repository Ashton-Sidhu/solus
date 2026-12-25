<script lang="ts">
  import {
    Camera as CameraIcon,
    Scan as ScanIcon,
    FolderPlus as FolderPlusIcon,
    HardDrive as HostIcon,
    LockKeyhole as LockIcon,
    Paperclip as PaperclipIcon,
    Plus as PlusIcon,
  } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { requestInputFocus } from "../../lib/inputFocus";

  interface Props {
    onAttachFile: () => void;
    onTakePhoto: (() => void) | null;
    onAttachFolder?: (() => void) | null;
    onScreenshot?: (() => void) | null;
    onAttachSecret?: (() => void) | null;
    onAddProject?: ((anchor: HTMLElement) => void) | null;
    onRunOn?: ((anchor: HTMLElement) => void) | null;
    runOnLabel?: string | null;
    triggerEl?: HTMLButtonElement | null;
    tabId?: string;
    disabled?: boolean;
    attachDisabled?: boolean;
    attachNote?: string | null;
  }
  let {
    onAttachFile,
    onTakePhoto,
    onAttachFolder,
    onScreenshot,
    onAttachSecret,
    onAddProject,
    onRunOn,
    runOnLabel = null,
    triggerEl = $bindable(null),
    tabId,
    disabled = false,
    attachDisabled = false,
    attachNote = null,
  }: Props = $props();

  let open = $state(false);
  let handedOff = false;
  let pendingList: ((anchor: HTMLElement) => void) | null = null;

  function choose(action: () => void) {
    handedOff = true;
    action();
  }

  function openListAfterClose(openList: ((anchor: HTMLElement) => void) | null | undefined) {
    if (!openList) return;
    handedOff = true;
    pendingList = openList;
  }

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault();
    const tookFocus = handedOff;
    handedOff = false;
    if (!tookFocus) requestInputFocus({ tabId });
  }

  function handleOpenChangeComplete(isOpen: boolean) {
    if (isOpen || !pendingList) return;
    const openList = pendingList;
    pendingList = null;
    if (triggerEl) openList(triggerEl);
  }
</script>

<DropdownMenu.Root bind:open onOpenChangeComplete={handleOpenChangeComplete}>
  <DropdownMenu.Trigger {disabled} bind:ref={triggerEl}>
    {#snippet child({ props })}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <button
              {...tooltipProps}
              {...props}
              type="button"
              aria-label="Add"
              data-composer-add-project={onAddProject ? "" : undefined}
              class="flex size-[1.875rem] shrink-0 items-center justify-center rounded-lg text-(--solus-text-tertiary) transition-[background-color,color,scale] duration-[var(--duration-quick)] ease-(--ease-premium) hover:bg-(--solus-surface-hover) hover:text-(--solus-text-secondary) active:scale-[0.96] focus-visible:bg-(--solus-accent-light) focus-visible:text-(--solus-text-primary) focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:tap-area {open
                ? 'bg-(--solus-surface-hover) text-(--solus-text-secondary)'
                : ''}"
            >
              <PlusIcon
                size={16}
                class="transition-transform duration-[var(--duration-quick)] ease-(--ease-premium) motion-reduce:transition-none {open
                  ? 'rotate-45'
                  : ''}"
              />
            </button>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={open ? null : "Add files and more"} />
      </TooltipUI.Root>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content
    side="top"
    align="start"
    sideOffset={6}
    onCloseAutoFocus={handleCloseAutoFocus}
    class="w-[min(16rem,calc(100vw-2rem))] text-workspace-chrome [&_.menu-row]:text-workspace-chrome"
  >
    <DropdownMenu.Item disabled={attachDisabled} onSelect={() => choose(onAttachFile)}>
      <PaperclipIcon class="size-4 text-(--solus-text-tertiary)" />
      <span class="flex min-w-0 flex-1 flex-col">
        <span>Attach files</span>
        {#if attachDisabled && attachNote}
          <span class="truncate text-xs text-(--solus-text-tertiary)">{attachNote}</span>
        {/if}
      </span>
      <DropdownMenu.Shortcut>{comboHint("global.attach-file")}</DropdownMenu.Shortcut>
    </DropdownMenu.Item>
    {#if onTakePhoto}
      <DropdownMenu.Item disabled={attachDisabled} onSelect={() => choose(onTakePhoto)}>
        <CameraIcon class="size-4 text-(--solus-text-tertiary)" />
        <span class="flex-1">Take photo</span>
      </DropdownMenu.Item>
    {/if}
    {#if onAttachFolder}
      <DropdownMenu.Item onSelect={() => choose(onAttachFolder)}>
        <FolderPlusIcon class="size-4 text-(--solus-text-tertiary)" />
        <span class="flex-1">Attach folder…</span>
      </DropdownMenu.Item>
    {/if}
    {#if onScreenshot}
      <DropdownMenu.Item onSelect={() => choose(onScreenshot)}>
        <ScanIcon class="size-4 text-(--solus-text-tertiary)" />
        <span class="flex-1">Take screenshot</span>
        <DropdownMenu.Shortcut>{comboHint("global.screenshot")}</DropdownMenu.Shortcut>
      </DropdownMenu.Item>
    {/if}
    {#if onAttachSecret}
      <DropdownMenu.Item onSelect={() => choose(onAttachSecret)}>
        <LockIcon class="size-4 text-(--solus-text-tertiary)" />
        <span class="flex-1">Attach secret…</span>
      </DropdownMenu.Item>
    {/if}
    {#if onAddProject || (onRunOn && runOnLabel)}
      <DropdownMenu.Separator />
    {/if}
    {#if onAddProject}
      <DropdownMenu.Item onSelect={() => openListAfterClose(onAddProject)}>
        <FolderPlusIcon class="size-4 text-(--solus-text-tertiary)" />
        <span class="flex-1">Add project…</span>
      </DropdownMenu.Item>
    {/if}
    {#if onRunOn && runOnLabel}
      <DropdownMenu.Item onSelect={() => openListAfterClose(onRunOn)}>
        <HostIcon class="size-4 text-(--solus-text-tertiary)" />
        <span class="flex-1">Run on…</span>
        <span class="max-w-28 truncate text-xs text-(--solus-text-tertiary)">{runOnLabel}</span>
      </DropdownMenu.Item>
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>
