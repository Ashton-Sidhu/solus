<script lang="ts">
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { Building2 as OrganizationIcon, Check as CheckIcon, ChevronDown as CaretDownIcon, Copy as CopyIcon, Globe as GlobeIcon, LoaderCircle as CircleNotchIcon, Lock as LockIcon, TriangleAlert as WarningIcon, Users as UsersIcon } from "@lucide/svelte";
  import { Switch } from "../ui/switch";
  import type { SessionActionLeaf } from "@solus/contracts/permissions";
  import type { ShareRole } from "@solus/contracts/sharing";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import BottomSheet from "../ui/bottom-sheet/bottom-sheet.svelte";
  import { accountStore, runtime, serversStore, sharesStore } from "../../contexts";
  import { uplinkStore } from "../../contexts/connections/uplink.store.svelte";
  import { logShareDialog } from "../../contexts/sharing/shares.store.svelte";
  import { isSolusApiId } from "@solus/contracts/uplink";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { LINK_LIFETIME_CHOICES, customActionRows, linkExpiryValue, linkSettingsSummary, presetLinkSummary, linkPresentation, ownerLabel, personCandidates, personRows, scopeKey, scopeOf, scopeOptions, linkToCopy, toggledActions, type PersonRow, type ScopeOption } from "./lib/share-rows";
  import { publishProblemMessage } from "./lib/publish-copy";
  import { inviteField, inviteFieldNote, movedCandidate, noMatchMessage, shareDialogTitle } from "./lib/share-invite";
  import { organizationConsoleUrl } from "../settings/organization/lib/organization-settings";
  import { localApi } from "@solus/client-core/local-api";
  import { userKey, type User } from "@solus/contracts/user";
  import UserAvatar from "../users/UserAvatar.svelte";

  /**
   * One share dialog for sessions and works (docs/plans/multiplayer-sharing.md
   * §4.1). A header that names what is shared, with Copy link; a row to add
   * people from the organization by name, with the role they get; then one
   * list of who has access: general access first — one choice of who else can
   * open it, with one role for that choice — then the people invited by name,
   * each with a role of their own. A modal where there is a keyboard; a sheet raised from the bottom
   * on a phone.
   *
   * The card sets the chrome rung once; every secondary line is `em`-relative to
   * it, so the whole dialog steps with the display like the settings rows do.
   */
  const target = $derived(sharesStore.dialog);
  /** Set while a Local work uploads: Share uploads it first (cloud-sharing.md §3). */
  const publication = $derived(target?.publication ?? null);
  const publishProblem = $derived(
    publication && target ? publishProblemMessage(publication.status, target.resource.kind, publication.organizationName) : null,
  );
  const list = $derived(target ? sharesStore.listFor(target.serverId, target.resource) : undefined);
  const directory = $derived(target ? sharesStore.directory : null);
  /** Until the first answer, a person the list names cannot be told from a former member. */
  const peopleLoaded = $derived(target ? sharesStore.directoryLoaded : false);
  const identity = $derived(target ? sharesStore.identities.get(target.serverId) : undefined);
  const canShare = $derived(list?.callerRole === "editor" || list?.callerRole === "owner");
  const useSheet = $derived(runtime.isTouchDevice && !runtime.hasKeyboardPointer);

  let copied = $state(false);
  /** The Advanced section starts closed for each resource: the link's settings are there when asked for. */
  let advancedOpen = $state(false);
  let query = $state("");
  /** The role a person added from the field gets. */
  let inviteRole = $state<ShareRole>("editor");
  /** The highlighted suggestion: Enter and Invite add it. */
  let activeCandidate = $state(0);
  let inviteInput = $state<HTMLInputElement | null>(null);
  let retryingPeople = $state(false);
  /** The modal card: the menus portal into it so they paint above its own scrim. */
  let dialogEl = $state<HTMLElement | null>(null);
  const menuPortal = $derived(dialogEl ? { to: dialogEl } : undefined);

  // The dialog opens on "Add people", or on itself when that field is absent,
  // so Escape reaches its handler at once. The field takes focus when it is
  // ready (people loaded, no write in flight), not while it is disabled, and
  // never from another control of the dialog. A phone gets the sheet without
  // its keyboard.
  function focusAddPeople(element: HTMLInputElement): void {
    if (invite.kind !== "ready" || sharesStore.busy || runtime.shouldSuppressFocus) return;
    const current = document.activeElement;
    if (current && current !== dialogEl && dialogEl?.contains(current)) return;
    element.focus({ preventScroll: true });
  }

  function focusDialog(element: HTMLElement): void {
    if (!element.contains(document.activeElement)) element.focus({ preventScroll: true });
  }

  $effect(() => {
    // Runs after the dialog's markup is in the DOM for this target.
    if (target) logShareDialog("share_dialog_shown", target);
  });

  $effect(() => {
    // A new target starts clean.
    void target;
    copied = false;
    query = "";
    activeCandidate = 0;
    inviteRole = "editor";
    advancedOpen = false;
  });

  const people = $derived(list ? personRows(list, directory, identity?.user ?? null) : []);
  const candidates = $derived(list && canShare ? personCandidates(list, directory, query) : []);
  /** A member reaches a host with an account token, which needs the host registered (not linked); the Solus API is reached as itself. Assumed until the host answers. */
  const membersReachable = $derived(!target || isSolusApiId(target.serverId) || uplinkStore.statusFor(target.serverId)?.registration.registered !== false);
  /** Whether the field can add anybody now, and the line that says why when it cannot. */
  const invite = $derived(inviteField({
    canShare: !!list && canShare,
    isSignedIn: accountStore.isSignedIn,
    organizationId: serversStore.activeOrganizationId,
    organizationName: serversStore.activeOrganizationName,
    peopleLoaded,
    directory,
    membersReachable,
  }));
  const inviteNote = $derived(inviteFieldNote(invite));
  const suggestionsOpen = $derived(invite.kind === "ready" && !!query.trim() && candidates.length > 0);
  const highlighted = $derived<User | null>(suggestionsOpen ? candidates[activeCandidate] ?? null : null);
  const consoleUrl = $derived(accountStore.state.kind === "signed-in" ? accountStore.state.consoleUrl : null);
  const heading = $derived(target ? shareDialogTitle(target.title, target.resource.kind) : "");

  const options = $derived(list ? scopeOptions(list, directory, serversStore.activeOrganizationId, ownerLabel(list, directory), { membersReachable }) : []);
  const selectedKey = $derived(list ? scopeKey(scopeOf(list)) : "private");
  const selected = $derived(options.find((option) => option.key === selectedKey) ?? options[0]);
  /** A custom link's rows, under the general access, while the link is the scope. */
  const customRows = $derived(list?.link?.role === "custom" ? customActionRows(list.link.actions ?? []) : []);
  /** The clock the expiry line reads; it is set when the dialog opens and when the link changes. */
  const openedAt = $derived.by(() => { void list?.link; return Date.now(); });
  /** What the Expires menu shows: "In 23 hours", "Never", or "Expired". */
  const linkExpiry = $derived(list?.link ? linkExpiryValue(list.link.expiresAt, openedAt) : "");

  async function setLinkAction(leaf: SessionActionLeaf, on: boolean): Promise<void> {
    if (!target || !list?.link || !canShare) return;
    await sharesStore.setLinkAccess(target.serverId, list, { actions: toggledActions(list.link.actions ?? [], leaf, on) });
  }

  async function setLinkLifetime(ms: number | null): Promise<void> {
    if (!target || !list?.link || !canShare) return;
    await sharesStore.setLinkAccess(target.serverId, list, { expiresInMs: ms });
  }
  const kindWord = $derived(target?.resource.kind ?? "session");

  function close(): void {
    sharesStore.close();
    requestInputFocus();
  }

  /** The general-access choice, or a role on it: either way the option becomes the scope, with that role. */
  async function chooseScope(option: ScopeOption, role?: ShareRole): Promise<void> {
    if (!target || !list || !canShare || option.unavailable) return;
    copied = false;
    const scope = role && option.scope.kind !== "private" ? { ...option.scope, role } : option.scope;
    await sharesStore.setScope(target.serverId, list, scope);
  }

  async function addPerson(user: User): Promise<void> {
    if (!target || !list || !canShare || sharesStore.busy) return;
    query = "";
    activeCandidate = 0;
    await sharesStore.setPersonRole(target.serverId, list, userKey(user.id), inviteRole);
    // The next natural step is another name.
    if (!runtime.shouldSuppressFocus) inviteInput?.focus({ preventScroll: true });
  }

  function onInviteKeydown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!suggestionsOpen) return;
      event.preventDefault();
      activeCandidate = movedCandidate(activeCandidate, candidates.length, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      if (highlighted) void addPerson(highlighted);
    }
  }

  async function retryPeople(): Promise<void> {
    if (retryingPeople) return;
    retryingPeople = true;
    try {
      await sharesStore.loadDirectory(true);
    } catch {
      // The line keeps saying the people did not load.
    } finally {
      retryingPeople = false;
    }
  }

  function openOrganizationInvite(): void {
    if (invite.kind !== "alone" || !consoleUrl) return;
    void localApi.openExternal(organizationConsoleUrl(consoleUrl, invite.organizationId, "invite"));
  }

  async function setRole(person: PersonRow, role: ShareRole): Promise<void> {
    if (!target || !list || !canShare || person.role === role) return;
    await sharesStore.setPersonRole(target.serverId, list, person.userId, role);
  }

  async function remove(person: PersonRow): Promise<void> {
    if (!target || !list || !canShare) return;
    await sharesStore.removePerson(target.serverId, list, person.userId);
  }

  const roleLabel = (role: ShareRole | "owner") => (role === "owner" ? "Owner" : role === "editor" ? "Can edit" : role === "commenter" ? "Can comment" : role === "custom" ? "Custom" : "Can view");
  // Only a work has comments and review decisions, so only a work offers a commenter.
  const roleChoices = $derived<readonly ShareRole[]>(target?.resource.kind === "work" ? ["viewer", "commenter", "editor"] : ["viewer", "editor"]);
  // A session's link can also be a custom role: the owner picks what a guest may do (custom-roles.md §4).
  // It is never an editor: a guest's turns would run on the sharer's login (provider-terms-compliance.md decision 1).
  const linkRoleChoices = $derived<readonly ShareRole[]>(target?.resource.kind === "session" ? ["viewer", "custom"] : roleChoices);

  const linkContext = $derived(target ? sharesStore.linkContext(target.serverId, target.resource) : null);
  /** The link as the host now holds it: always at hand for whoever may share. */
  const link = $derived(list && linkContext ? linkPresentation(list.link, linkContext, canShare, list.resource) : null);
  /** The app's address, which each person opens with their own sign-in. */
  const memberLink = $derived(target ? sharesStore.memberLinkUrl(target.serverId, target.resource) : null);
  /** Copy copies the current scope's link; only the access choice changes who can open it. */
  const copyTarget = $derived(list ? linkToCopy(list, link, memberLink) : null);
  const canCopy = $derived(canShare && !sharesStore.busy && !!copyTarget);

  async function copyLink(): Promise<void> {
    if (!copyTarget || !canCopy) return;
    try {
      await navigator.clipboard.writeText(copyTarget.text);
      copied = true;
      toasts.success(copyTarget.kind === "guest" ? "Link copied · anyone with it can open it" : "Link copied · only people with access can open it");
    } catch {
      toasts.error("Couldn't copy the link");
    }
  }

  // A modal: shortcuts behind it stay quiet while it is open.
  useScope("modal-dialog", { exclusive: true, pre: true, active: () => !!target });
</script>

{#snippet scopeIcon(option: ScopeOption)}
  {#if option.scope.kind === "private"}
    <LockIcon size={16} class="size-4 shrink-0" />
  {:else if option.scope.kind === "team"}
    <UsersIcon size={16} class="size-4 shrink-0" />
  {:else if option.scope.kind === "organization"}
    <OrganizationIcon size={16} class="size-4 shrink-0" />
  {:else}
    <GlobeIcon size={16} class="size-4 shrink-0" />
  {/if}
{/snippet}

{#snippet roleMenu(current: ShareRole, onSelect: (role: ShareRole) => void, onRemove: (() => void) | null, testId: string, choices: readonly ShareRole[] = roleChoices)}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <!-- One width for every role, so choosing another never moves the row. -->
        <Button {...props} variant="ghost" size="sm" class="w-32 shrink-0 justify-end gap-1 px-2 text-workspace-chrome font-normal text-foreground aria-expanded:bg-transparent pointer-coarse:tap-area" data-testid={testId} disabled={sharesStore.busy}>
          {roleLabel(current)}
          <CaretDownIcon />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" class="w-auto min-w-36" portalProps={menuPortal}>
      {#each choices as role (role)}
        <DropdownMenu.Item onSelect={() => onSelect(role)} data-testid="share-role-choice" data-role={role}>
          <span class="flex-1">{roleLabel(role)}</span>
          {#if role === current}<CheckIcon />{/if}
        </DropdownMenu.Item>
      {/each}
      {#if onRemove}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={onRemove}>Remove access</DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

{#snippet dialogHeader()}
  <!-- What is shared, and the link beside it. Copy link copies the current
       scope's link; the URL itself never needs to be read, so it is not shown. -->
  <header class="flex min-h-10 items-center gap-3">
    <h2 id="share-dialog-title" class="min-w-0 flex-1 truncate text-[1.0625em] font-semibold text-foreground" title={heading} data-testid="share-title">{heading}</h2>
    {#if list && canShare && !publication}
      <Button variant="outline" class="h-9 w-32 shrink-0 gap-2 rounded-xl px-3 text-workspace-chrome pointer-coarse:tap-area" onclick={copyLink} disabled={!canCopy} data-testid="share-copy-link" data-link={copyTarget?.text ?? undefined}>
        {#if copied}<CheckIcon class="size-4" />{:else}<CopyIcon class="size-4" />{/if}
        {copied ? "Copied" : "Copy link"}
      </Button>
    {/if}
  </header>
{/snippet}

{#snippet dialogBody()}
  {#if publication && target}
    <!-- Share is the opt-in: the resource is already on its way to the
         window's organization, and the list below takes its place on receipt. -->
    <section class="flex flex-col gap-2" aria-label="Uploading" data-testid="share-publish" data-state={publication.status.kind}>
      {#if publication.status.kind === "pending"}
        <p class="flex items-center gap-2 py-4 text-muted-foreground" role="status">
          <CircleNotchIcon size={14} class="shrink-0 motion-safe:animate-spin" />
          Uploading to {publication.organizationName} to get a link…
        </p>
      {:else if publishProblem}
        <p class="text-pretty text-(--solus-status-error)" role="alert">{publishProblem}</p>
      {/if}
      <p class="text-pretty text-[0.875em] text-muted-foreground">
        Sharing puts this {kindWord} in {publication.organizationName} on Solus Cloud, where the people you choose can open it.
      </p>
      {#if publication.status.kind === "failed" || publication.status.kind === "offline"}
        <Button variant="outline" class="mt-2 h-10 self-start rounded-xl px-4" onclick={() => void sharesStore.publish()} data-testid="share-publish-retry">Retry</Button>
      {/if}
    </section>
  {:else if !list}
    <p class="py-6 text-center text-muted-foreground" role="status">Loading who can open it…</p>
  {:else}
    <!-- Add people from the organization by name, with the role they get. The
         host shares with a member's account, a team, or the organization; an
         email outside the organization names nobody it knows, so when the field
         cannot add anybody one line says why in its place. -->
    {#if invite.kind === "ready" || invite.kind === "loading"}
      <div class="flex flex-col gap-1.5">
        <!-- The suggestions open under the whole row, so a name and its email have room. -->
        <div class="relative flex flex-wrap items-center gap-2">
          <div class="min-w-0 grow basis-56">
            <Input
              bind:value={query}
              bind:ref={inviteInput}
              placeholder={invite.kind === "loading" ? "Loading people…" : `Add people from ${invite.organizationName}`}
              aria-label="Add people"
              aria-busy={invite.kind === "loading"}
              role="combobox"
              aria-expanded={suggestionsOpen}
              aria-controls="share-invite-suggestions"
              aria-activedescendant={highlighted ? `share-candidate-${userKey(highlighted.id)}` : undefined}
              aria-autocomplete="list"
              autocomplete="off"
              data-testid="share-add-people"
              data-state={invite.kind}
              class="h-10 rounded-xl bg-muted/40 px-3.5 text-workspace-chrome pointer-coarse:h-11"
              disabled={sharesStore.busy || invite.kind === "loading"}
              oninput={() => (activeCandidate = 0)}
              onkeydown={onInviteKeydown}
              {@attach focusAddPeople}
            />
          </div>
          <div class="ml-auto flex shrink-0 items-center gap-1">
            {@render roleMenu(inviteRole, (role) => (inviteRole = role), null, "share-invite-role")}
            <Button class="h-10 shrink-0 rounded-xl px-4 pointer-coarse:tap-area" onclick={() => highlighted && void addPerson(highlighted)} disabled={!highlighted || sharesStore.busy} data-testid="share-invite">Invite</Button>
          </div>
          {#if suggestionsOpen}
            <ul id="share-invite-suggestions" class="absolute inset-x-0 top-full z-10 mt-2 max-h-72 overflow-y-auto rounded-xl border-[0.0625rem] border-(--solus-popover-border) bg-(--solus-popover-bg) p-1.5 shadow-[shadow:var(--solus-popover-shadow)]" role="listbox" aria-label="People to add">
              {#each candidates as candidate, index (userKey(candidate.id))}
                {@const candidateKey = userKey(candidate.id)}
                <li id="share-candidate-{candidateKey}" role="option" aria-selected={index === activeCandidate}>
                  <button
                    type="button"
                    tabindex="-1"
                    class="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 text-left hover:bg-muted pointer-coarse:min-h-14 {index === activeCandidate ? 'bg-muted' : ''}"
                    data-testid="share-candidate"
                    data-user-id={candidateKey}
                    onpointerenter={() => (activeCandidate = index)}
                    onclick={() => void addPerson(candidate)}
                  >
                    <UserAvatar user={candidate} size={32} />
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                      <span class="truncate text-foreground">{candidate.displayName}</span>
                      {#if candidate.email}<span class="truncate text-[0.875em] text-muted-foreground">{candidate.email}</span>{/if}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
        {#if invite.kind === "ready" && query.trim() && candidates.length === 0}
          <p class="px-1 text-pretty text-[0.875em] text-muted-foreground" data-testid="share-invite-no-match">{noMatchMessage(query, invite.organizationName)}</p>
        {/if}
      </div>
    {:else if inviteNote}
      <div class="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-muted/40 px-3.5 py-2" data-testid="share-invite-note" data-state={invite.kind} role={invite.kind === "failed" ? "alert" : undefined}>
        <span class="min-w-0 flex-1 basis-48 text-pretty text-muted-foreground">{inviteNote}</span>
        {#if invite.kind === "failed"}
          <Button variant="outline" size="sm" class="ml-auto shrink-0 text-workspace-chrome pointer-coarse:tap-area" onclick={() => void retryPeople()} disabled={retryingPeople} data-testid="share-invite-retry">{retryingPeople ? "Retrying…" : "Retry"}</Button>
        {:else if invite.kind === "alone" && consoleUrl}
          <Button variant="outline" size="sm" class="ml-auto shrink-0 text-workspace-chrome pointer-coarse:tap-area" onclick={openOrganizationInvite} data-testid="share-invite-organization">Invite to {invite.organizationName}</Button>
        {/if}
      </div>
    {/if}

    <!-- Who has access: the general access first, then the people invited by
         name, the owner first. General access is one choice, widest last. Each
         choice holds the ones before it — the organization has every team, the
         link has everyone — so widening never takes the resource from a group
         that had it. Each choice explains itself in the menu, not on the
         dialog. A person named here keeps their own role whatever general
         access says. -->
    <section class="flex flex-col gap-3" aria-label="Who has access">
      <h3 class="text-muted-foreground">Who has access</h3>
      <ul class="flex flex-col gap-3" data-testid="share-people">
        {#if selected}
          <li class="flex min-h-12 items-center gap-3.5 pointer-coarse:min-h-14" aria-label="General access">
            <span class="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border-[0.0625rem] border-border bg-muted text-foreground">{@render scopeIcon(selected)}</span>
            <span class="flex min-w-0 flex-1 items-center">
              {#if canShare}
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger>
                    {#snippet child({ props })}
                      <button {...props} type="button" class="-mx-1.5 inline-flex h-8 max-w-full min-w-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md px-1.5 text-left font-medium text-foreground hover:bg-muted data-[state=open]:bg-transparent disabled:cursor-default pointer-coarse:h-10" title={selected.detail} data-testid="share-scope" data-scope={selected.key} disabled={sharesStore.busy}>
                        <span class="truncate">{selected.name}</span>
                        <CaretDownIcon size={16} class="shrink-0 text-muted-foreground" />
                      </button>
                    {/snippet}
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="start" class="w-auto min-w-72 p-1.5" portalProps={menuPortal}>
                    {#each options as option (option.key)}
                      <DropdownMenu.Item onSelect={(event) => { if (option.unavailable) event.preventDefault(); else void chooseScope(option); }} aria-disabled={option.unavailable ? true : undefined} title={option.unavailable} class="h-auto gap-3 py-2 {option.unavailable ? 'opacity-50' : ''}" data-testid="share-scope-option" data-scope={option.key} data-unavailable={option.unavailable ? "true" : undefined}>
                        {@render scopeIcon(option)}
                        <span class="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                          <span class="truncate">{option.name}</span>
                          <span class="truncate text-[0.875em] text-muted-foreground">{option.unavailable ?? option.detail}</span>
                        </span>
                        {#if option.key === selected.key}<CheckIcon />{/if}
                      </DropdownMenu.Item>
                    {/each}
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              {:else}
                <span class="truncate font-medium text-foreground" title={selected.detail}>{selected.name}</span>
              {/if}
            </span>
            {#if selected.role}
              {#if canShare}
                {@render roleMenu(selected.role, (role) => void chooseScope(selected, role), null, "share-scope-role", selected.scope.kind === "link" ? linkRoleChoices : roleChoices)}
              {:else}
                <span class="w-32 shrink-0 pr-2 text-right text-muted-foreground">{roleLabel(selected.role)}</span>
              {/if}
            {/if}
          </li>
        {/if}
        {#if !peopleLoaded}
          <li class="flex min-h-12 items-center text-muted-foreground pointer-coarse:min-h-14" role="status">Loading people…</li>
        {:else}
          {#each people as person (person.userId)}
            <li class="flex min-h-12 items-center gap-3.5 pointer-coarse:min-h-14" data-testid="share-person" data-user-id={person.userId} data-role={person.role}>
              <UserAvatar user={person.user} size={36} />
              <span class="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                <span class="truncate font-medium text-foreground">{person.user.displayName}{#if person.isSelf}<span class="ml-1 font-normal text-muted-foreground">(you)</span>{/if}</span>
                {#if person.detail}<span class="truncate text-[0.875em] text-muted-foreground">{person.detail}</span>{/if}
              </span>
              {#if person.role === "owner" || !canShare}
                <span class="w-32 shrink-0 pr-2 text-right text-muted-foreground">{roleLabel(person.role)}</span>
              {:else}
                {@render roleMenu(person.role, (role) => void setRole(person, role), () => void remove(person), "share-person-role")}
              {/if}
            </li>
          {/each}
        {/if}
      </ul>
      {#if link?.kind === "unreachable"}
        <p class="text-pretty text-[0.875em] text-muted-foreground" data-testid="share-unreachable">Nobody can reach this computer for a link. Link this computer under Connections, or use Tailscale. A link never goes over a plain network address, where anyone on the network could read it.</p>
      {:else if link?.kind === "unavailable"}
        <p class="text-pretty text-[0.875em] text-muted-foreground">This old link cannot be copied. Choose another access, then the link again, to get a new one.</p>
      {/if}
    </section>

    {#if list.link && canShare}
      <!-- The link's own settings stay out of the way until asked for: what a
           custom link lets a guest do, and how long it lasts. Closed, the row
           says both in one line. -->
      <section class="border-t-[0.0625rem] border-border pt-2" aria-label="Advanced link settings" data-testid="share-link-settings">
        <button
          type="button"
          class="-mx-2 flex min-h-10 w-[calc(100%+1rem)] cursor-pointer items-center gap-2 overflow-hidden rounded-md px-2 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-12"
          aria-expanded={advancedOpen}
          aria-controls="share-link-advanced"
          data-testid="share-link-advanced-toggle"
          onclick={() => (advancedOpen = !advancedOpen)}
        >
          <span class="shrink-0 font-medium text-foreground">Advanced</span>
          <span class="min-w-0 flex-1 truncate text-right text-[0.875em] text-muted-foreground" data-testid="share-link-summary">{linkSettingsSummary(list.link, openedAt)}</span>
          <CaretDownIcon size={16} class="shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 {advancedOpen ? 'rotate-180' : ''}" />
        </button>
        {#if advancedOpen}
          <div id="share-link-advanced" class="flex flex-col gap-3 pt-2">
            {#if customRows.length === 0 && target}
              <p class="text-pretty text-[0.875em] text-muted-foreground" data-testid="share-link-preset">{presetLinkSummary(list.link.role, target.resource.kind)}</p>
            {:else}
              <ul class="flex flex-col gap-2.5" aria-label="What anyone with the link can do">
                {#each customRows as item (item.leaf)}
                  <li class="flex items-start gap-3" data-testid="share-link-action" data-action={item.leaf} data-on={item.isOn ? "true" : "false"}>
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                      <span class="text-foreground">{item.row.label}{#if item.isLocked}<span class="ml-1.5 text-[0.875em] text-muted-foreground">Always on</span>{/if}</span>
                      {#if item.row.detail}<span class="text-pretty text-[0.875em] text-muted-foreground">{item.row.detail}</span>{/if}
                      {#if item.row.warning}
                        <!-- Always there, so turning the switch on only colours it: the rows below never move. -->
                        <span class="flex items-center gap-1.5 text-[0.875em] {item.isOn ? 'text-(--solus-status-permission)' : 'text-muted-foreground'}" data-testid="share-link-warning" data-on={item.isOn ? "true" : "false"}><WarningIcon size={14} class="shrink-0" />{item.row.warning}</span>
                      {/if}
                    </span>
                    <Switch
                      checked={item.isOn}
                      disabled={item.isLocked || sharesStore.busy}
                      onCheckedChange={(next) => void setLinkAction(item.leaf, next)}
                      aria-label={item.row.label}
                    />
                  </li>
                {/each}
              </ul>
            {/if}
            <div class="flex items-center gap-3">
              <span class="min-w-0 flex-1 text-foreground" id="share-link-expires-label">Expires</span>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger>
                  {#snippet child({ props })}
                    <Button {...props} variant="ghost" size="sm" class="w-36 shrink-0 justify-end gap-1 px-2 text-workspace-chrome font-normal tabular-nums text-foreground aria-expanded:bg-transparent pointer-coarse:tap-area" aria-describedby="share-link-expires-label" data-testid="share-link-lifetime" disabled={sharesStore.busy}>
                      <span data-testid="share-link-expiry">{linkExpiry}</span>
                      <CaretDownIcon />
                    </Button>
                  {/snippet}
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end" class="w-auto min-w-36" portalProps={menuPortal}>
                  {#each LINK_LIFETIME_CHOICES as choice (choice.label)}
                    <DropdownMenu.Item onSelect={() => void setLinkLifetime(choice.ms)} data-testid="share-link-lifetime-choice">{choice.label}</DropdownMenu.Item>
                  {/each}
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            </div>
          </div>
        {/if}
      </section>
    {/if}
  {/if}
{/snippet}

{#if target}
  {#if useSheet}
    <BottomSheet label={heading} onClose={close}>
      {#snippet header()}{@render dialogHeader()}{/snippet}
      <div class="flex flex-col gap-6 pb-4">{@render dialogBody()}</div>
    </BottomSheet>
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      data-solus-ui
      class="fixed inset-0 z-[10008] flex items-start justify-center modal-backdrop px-4 pt-[14vh] pointer-events-auto motion-safe:animate-[backdrop-fade_140ms_ease-out]"
      role="presentation"
      onclick={(event) => { if (event.target === event.currentTarget) close(); }}
      onkeydown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}
    >
      <!-- A header that names what is shared, and no footer: Escape or a click
           outside closes it. -->
      <div
        class="share-dialog-enter flex outline-none max-h-[min(46rem,85svh)] w-[clamp(28rem,50vw,40rem)] max-w-[calc(100vw-3rem)] origin-top flex-col overflow-hidden rounded-3xl border-[0.0625rem] border-(--solus-popover-border) bg-(--solus-popover-bg) text-workspace-chrome shadow-[shadow:var(--solus-popover-shadow),inset_0_0.0625rem_0_rgba(255,255,255,0.14),0_1.75rem_3.125rem_-1.125rem_rgba(0,0,0,0.24),0_4.375rem_8.125rem_-3.125rem_rgba(0,0,0,0.34)] [.dark_&]:shadow-[shadow:var(--solus-popover-shadow),inset_0_0.0625rem_0_rgba(255,255,255,0.06),0_1.75rem_3.125rem_-1.125rem_rgba(0,0,0,0.45),0_4.375rem_8.125rem_-3.125rem_rgba(0,0,0,0.55)]"
        role="dialog"
        aria-labelledby="share-dialog-title"
        aria-modal="true"
        tabindex="-1"
        data-testid="share-dialog"
        data-kind={target.resource.kind}
        bind:this={dialogEl}
        {@attach focusDialog}
      >
        <div class="flex flex-col gap-5 overflow-y-auto p-7 [scrollbar-gutter:stable]">
          {@render dialogHeader()}
          {@render dialogBody()}
        </div>
      </div>
    </div>
  {/if}
{/if}

<style>
  /* Keyframes cannot be expressed as Tailwind utilities. `backwards`, not
     `both`: a retained end transform keeps the panel on its own compositing
     layer and blurs its text (see index.css msg-in-up note). */
  .share-dialog-enter {
    animation: share-dialog-enter 180ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
  }

  @media (prefers-reduced-motion: reduce) {
    .share-dialog-enter {
      animation: none;
    }
  }

  @keyframes share-dialog-enter {
    from {
      opacity: 0;
      transform: translate3d(0, 0.25rem, 0) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0) scale(1);
    }
  }
</style>
