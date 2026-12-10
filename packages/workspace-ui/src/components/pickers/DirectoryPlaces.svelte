<script lang="ts">
  import Icon from "@iconify/svelte";
  import {
    CircleArrowDown as DownloadsIcon,
    FileText as DocumentsIcon,
    Folder as FolderIcon,
    FolderCode as ProjectsIcon,
    HardDrive as RootIcon,
    House as HouseIcon,
    Link2 as GitUrlIcon,
    Monitor as DesktopIcon,
    UserRound as MemberIcon,
  } from "@lucide/svelte";
  import type { GitSection, Place, PlaceIcon } from "./lib/picker-places";

  interface Props {
    locations: Place[];
    members: Place[];
    recents: Array<{ label: string; path: string }>;
    activePath: string;
    onNavigate: (path: string) => void;
    gitSection?: GitSection | null;
    onGitSection?: (section: GitSection) => void;
  }

  let { locations, members, recents, activePath, onNavigate, gitSection = null, onGitSection }: Props = $props();
</script>

<nav
  class="my-2 ml-2 flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto rounded-xl p-2 shadow-[0_0_0_0.5px_var(--hairline-strong),0_0.0625rem_0.125rem_-0.0625rem_rgba(0,0,0,0.08)]"
  aria-label="Places"
>
  {#snippet heading(label: string)}
    <span class="flex h-7 shrink-0 items-center px-2.5 text-xs text-muted-foreground select-none">{label}</span>
  {/snippet}

  {#snippet place(label: string, target: string, icon: PlaceIcon)}
    {@const isActive = !gitSection && activePath === target}
    <button
      type="button"
      class="flex h-8 w-full shrink-0 items-center gap-2.5 overflow-hidden rounded-lg px-2.5 text-left text-workspace-chrome outline-none
        [transition:background-color_var(--duration-quick)_var(--ease-premium),color_var(--duration-quick)_var(--ease-premium)] motion-reduce:transition-none
        focus-visible:ring-2 focus-visible:ring-(--solus-accent)
        {isActive ? 'bg-[var(--wash-3)] font-medium text-foreground' : 'text-(--solus-text-secondary) hover:bg-[var(--wash-2)]'}"
      onclick={() => onNavigate(target)}
      title={target}
    >
      <span class="shrink-0 {isActive ? 'text-foreground' : 'text-muted-foreground'}">
        {#if icon === "home"}
          <HouseIcon size={16} />
        {:else if icon === "projects"}
          <ProjectsIcon size={16} />
        {:else if icon === "root"}
          <RootIcon size={16} />
        {:else if icon === "desktop"}
          <DesktopIcon size={16} />
        {:else if icon === "documents"}
          <DocumentsIcon size={16} />
        {:else if icon === "downloads"}
          <DownloadsIcon size={16} />
        {:else if icon === "member"}
          <MemberIcon size={16} />
        {:else}
          <FolderIcon size={16} />
        {/if}
      </span>
      <span class="truncate">{label}</span>
    </button>
  {/snippet}

  {#snippet gitPlace(section: GitSection, label: string)}
    {@const isActive = gitSection === section}
    <button
      type="button"
      aria-current={isActive ? "page" : undefined}
      class="flex h-8 w-full shrink-0 items-center gap-2.5 overflow-hidden rounded-lg px-2.5 text-left text-workspace-chrome outline-none
        [transition:background-color_var(--duration-quick)_var(--ease-premium),color_var(--duration-quick)_var(--ease-premium)] motion-reduce:transition-none
        focus-visible:ring-2 focus-visible:ring-(--solus-accent)
        {isActive ? 'bg-[var(--wash-3)] font-medium text-foreground' : 'text-(--solus-text-secondary) hover:bg-[var(--wash-2)]'}"
      onclick={() => onGitSection?.(section)}
    >
      <span class="shrink-0 {isActive ? 'text-foreground' : 'text-muted-foreground'}">
        {#if section === "github"}
          <Icon icon="simple-icons:github" width={16} />
        {:else}
          <GitUrlIcon size={16} />
        {/if}
      </span>
      <span class="truncate">{label}</span>
    </button>
  {/snippet}

  {#if locations.length > 0}
    {@render heading("Places")}
    {#each locations as loc (loc.path)}
      {@render place(loc.label, loc.path, loc.icon)}
    {/each}
  {/if}

  {#if members.length > 0}
    <div class="h-3 shrink-0"></div>
    {@render heading("Members")}
    {#each members as member (member.path)}
      {@render place(member.label, member.path, member.icon)}
    {/each}
  {/if}

  {#if onGitSection}
    <div class="h-3 shrink-0"></div>
    {@render heading("From Git")}
    {@render gitPlace("github", "GitHub")}
    {@render gitPlace("url", "Git URL")}
  {/if}

  {#if recents.length > 0}
    <div class="h-3 shrink-0"></div>
    {@render heading("Recent projects")}
    {#each recents as recent (recent.path)}
      {@render place(recent.label, recent.path, "folder")}
    {/each}
  {/if}
</nav>
