<script lang="ts">
  import {
    Copy as CopyIcon,
    Download as DownloadSimpleIcon,
    FileOutput as FileOutputIcon,
    Folder as FolderIcon,
    GitPullRequest as GitPullRequestIcon,
    Pen as PencilSimpleIcon,
    Trash2 as TrashIcon,
    Ellipsis as DotsThreeIcon,
    Users as UsersIcon,
  } from "@lucide/svelte";
  import ShareButton from "../sharing/ShareButton.svelte";
  import WorkReviewControl from "./WorkReviewControl.svelte";
  import WorkPresence from "./WorkPresence.svelte";
  import { getWorkPaneContext } from "./lib/work-pane-context";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { getClientShellContext, getSurfaceContext, accountStore, hosts, sharesStore } from "../../contexts";
  import { exportFileName } from "../pickers/lib/export-file-name";
  import {
    downloadPayload,
    type WorkCopyFormat,
    type WorkExportFormat,
    type WorkExportRequest,
  } from "./lib/work-export";
  import { toasts } from "../../lib/toasts";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "../ui/button";

  interface Props {
    onStartRename?: () => void;
    copied: boolean;
    copy: () => void;
    workId?: string;
    title?: string;
    currentContent?: string;
    getCurrentContent?: () => string;
    exportFormats?: WorkExportFormat[];
    copyFormats?: WorkCopyFormat[];
    onExport?: (request: WorkExportRequest) => void;
    hostIsRemote?: boolean;
    onDelete?: () => void;
    onDuplicate?: () => void | Promise<void>;
  }

  let {
    onStartRename,
    copied,
    copy,
    workId,
    title = "Work",
    currentContent = "",
    getCurrentContent,
    exportFormats = [],
    copyFormats = [],
    onExport,
    hostIsRemote = false,
    onDelete,
    onDuplicate,
  }: Props = $props();

  const session = getSurfaceContext();
  const shell = getClientShellContext();

  let overflowOpen = $state(false);

  const canSave = $derived(!!onExport && exportFormats.length > 0);
  const canExport = $derived(!!onExport);
  const canDownload = $derived(hostIsRemote && exportFormats.length > 0);

  function resolvedContent() {
    return getCurrentContent?.() ?? currentContent;
  }

  async function encode(format: WorkExportFormat) {
    try {
      const payload = await format.produce();
      if (!payload) toasts.info("Nothing to export — this work is empty");
      return payload;
    } catch {
      toasts.error(`Couldn't build the ${format.label} file`);
      return null;
    }
  }

  async function save(format: WorkExportFormat) {
    const payload = await encode(format);
    if (!payload) return;
    onExport?.({ fileName: exportFileName(title, format.extension), payload });
  }

  async function download(format: WorkExportFormat) {
    const payload = await encode(format);
    if (!payload) return;
    downloadPayload(exportFileName(title, format.extension), format.mimeType, payload);
  }

  let historyOpen = $state(false);
  const inWorkPane = !!getWorkPaneContext();
  const workType = $derived(workId ? session.worksStore.get(workId)?.type ?? session.worksStore.savedWork(workId)?.type ?? "doc" : "doc");
  const hasOutput = $derived(canSave || canExport || canDownload || copyFormats.length > 0);

  const shareServerId = $derived(workId ? session.worksStore.hostFor(workId) ?? null : null);
  const shareResource = $derived(workId ? ({ kind: "work", id: workId } as const) : null);
  const canShare = $derived(!!shareServerId && !!shareResource && sharesStore.canShareFrom(shareServerId, "work"));
  const shareOffered = $derived(
    shell.canOpenResource("workspace") && (canShare || (!!shareServerId && !!shareResource && !accountStore.isSignedIn)),
  );
  let shareButtonWidth = $state(0);
  const shareInHeader = $derived(shareButtonWidth > 0);

  let publishOpen = $state(false);
  const canPublishToPullRequest = $derived(
    workType !== "slides" && !!shareServerId && (hosts.get(shareServerId)?.me.may("host.git.write") ?? false),
  );

  function openShare() {
    if (!shareServerId || !shareResource) return;
    sharesStore.open({ serverId: shareServerId, resource: shareResource, title });
  }
</script>

{#snippet formatGroup(
  kind: "save" | "download",
  verb: string,
  formats: WorkExportFormat[],
  run: (format: WorkExportFormat) => Promise<void>,
)}
  {#snippet glyph()}
    {#if kind === "save"}<FolderIcon size={14} />{:else}<DownloadSimpleIcon size={14} />{/if}
  {/snippet}
  {#if formats.length === 1}
    <DropdownMenu.Item data-testid={`${kind}-work`} onSelect={() => void run(formats[0])}>
      {@render glyph()}
      <span class="flex-1 text-left">{verb} {formats[0].label}{kind === "save" ? "…" : ""}</span>
    </DropdownMenu.Item>
  {:else}
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger data-testid={`${kind}-work`}>
        {@render glyph()}
        <span class="flex-1 text-left">{verb}</span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.SubContent class="w-auto min-w-40">
        {#each formats as format (format.extension)}
          <DropdownMenu.Item
            data-testid={`${kind}-work-${format.extension}`}
            onSelect={() => void run(format)}
          >
            {format.label}{kind === "save" ? "…" : ""}
          </DropdownMenu.Item>
        {/each}
      </DropdownMenu.SubContent>
    </DropdownMenu.Sub>
  {/if}
{/snippet}

<div class="contents">
{#if workId}
  <WorkPresence serverId={shareServerId} {workId} />
{/if}

{#if workId && inWorkPane}
  <WorkReviewControl {workId} {title} type={workType} currentContent={resolvedContent} />
{/if}

{#if workId && shareOffered}
  <span class="inline-flex shrink-0 @max-[36rem]:hidden" bind:clientWidth={shareButtonWidth}>
    <ShareButton serverId={shareServerId} resource={shareResource} {title} labelled class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-background pl-2.5 pr-3 text-workspace-chrome text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_2px_10px_color-mix(in_oklch,var(--foreground)_7%,transparent)] transition-colors hover:bg-[var(--wash-1)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--solus-accent-border) max-md:h-10 max-md:pl-3 max-md:pr-3.5 [&_svg]:size-[15px] [&_svg]:stroke-[1.5]" />
  </span>
{/if}

<div class={PAGE_PILL_GROUP} role="group" aria-label="History and more actions">
{#if workId}
  <Button
    variant="ghost"
    size="xs"
    class="h-7 shrink-0 cursor-pointer rounded-full px-2.5 text-workspace-chrome font-normal text-foreground hover:bg-[var(--wash-1)] pointer-coarse:tap-area max-md:h-10 max-md:px-3.5"
    data-testid="view-changes"
    onclick={() => (historyOpen = true)}
    title="See every version of this work"
  >
    History
  </Button>
{/if}

  <DropdownMenu.Root bind:open={overflowOpen}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button {...props} variant="ghost" size="icon-sm" class="{PAGE_PILL_ICON_BTN} cursor-pointer max-md:size-10" data-testid="work-actions-menu" title="More actions" aria-label="More actions">
          <DotsThreeIcon class="size-4" strokeWidth={1.5} />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} collisionPadding={8} class="w-auto min-w-56 whitespace-nowrap">
      <DropdownMenu.Label>Document actions</DropdownMenu.Label>
      <DropdownMenu.Item data-testid="copy-work" onSelect={copy}>
        <CopyIcon size={14} /><span class="flex-1 text-left">{copied ? "Copied!" : "Copy"}</span>
      </DropdownMenu.Item>
      {#if onStartRename}
        <DropdownMenu.Item data-testid="rename-work" onSelect={() => onStartRename?.()}>
          <PencilSimpleIcon size={14} /><span class="flex-1 text-left">Rename</span>
        </DropdownMenu.Item>
      {/if}
      {#if onDuplicate}
        <DropdownMenu.Item data-testid="duplicate-work" onSelect={() => onDuplicate?.()}>
          <CopyIcon size={14} /><span class="flex-1 text-left">Duplicate</span>
        </DropdownMenu.Item>
      {/if}
      {#if shareOffered && !shareInHeader}
        <DropdownMenu.Item data-testid="share-work" disabled={!accountStore.isSignedIn} title={!accountStore.isSignedIn ? "Sign in to share" : undefined} onSelect={openShare}>
          <UsersIcon size={14} /><span class="flex-1 text-left">Share…</span>
        </DropdownMenu.Item>
      {/if}

      {#if canPublishToPullRequest}
        <DropdownMenu.Item data-testid="publish-work-to-pull-request" onSelect={() => (publishOpen = true)}>
          <GitPullRequestIcon size={14} /><span class="flex-1 text-left">Publish to pull request…</span>
        </DropdownMenu.Item>
      {/if}

      {#if hasOutput}
        <DropdownMenu.Separator />
        <DropdownMenu.Label>Save &amp; export</DropdownMenu.Label>
        {#if canSave}
          {@render formatGroup("save", "Save as", exportFormats, save)}
        {/if}
        {#if canExport}
          <DropdownMenu.Item data-testid="export-work" onSelect={() => onExport?.({ source: "host" })}>
            <FileOutputIcon size={14} /><span class="flex-1 text-left">Export…</span>
          </DropdownMenu.Item>
        {/if}
        {#if copyFormats.length > 0}
          {#if copyFormats.length === 1}
            <DropdownMenu.Item data-testid="copy-work-as" onSelect={() => void copyFormats[0].copy()}>
              <CopyIcon size={14} /><span class="flex-1 text-left">Copy as {copyFormats[0].label}</span>
            </DropdownMenu.Item>
          {:else}
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger data-testid="copy-work-as">
                <CopyIcon size={14} /><span class="flex-1 text-left">Copy as</span>
              </DropdownMenu.SubTrigger>
              <DropdownMenu.SubContent class="w-auto min-w-40">
                {#each copyFormats as format (format.id)}
                  <DropdownMenu.Item onSelect={() => void format.copy()}>{format.label}</DropdownMenu.Item>
                {/each}
              </DropdownMenu.SubContent>
            </DropdownMenu.Sub>
          {/if}
        {/if}
        {#if canDownload}
          {@render formatGroup("download", "Download", exportFormats, download)}
        {/if}
      {/if}

      {#if onDelete}
        <DropdownMenu.Separator />
        <DropdownMenu.Item data-testid="delete-work" variant="destructive" onSelect={() => onDelete?.()}>
          <TrashIcon size={14} /><span class="flex-1 text-left">Delete</span>
        </DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
</div>
</div>

{#if workId && publishOpen}
  {#await import("./PublishToPullRequestDialog.svelte") then module}
    {@const PublishToPullRequestDialog = module.default}
    <PublishToPullRequestDialog bind:open={publishOpen} {workId} {title} />
  {/await}
{/if}

{#if workId && historyOpen}
  {#await import("./WorkHistoryDialog.svelte") then module}
    {@const WorkHistoryDialog = module.default}
    <WorkHistoryDialog bind:open={historyOpen} {workId} {title} type={workType} currentContent={resolvedContent} />
  {/await}
{/if}
