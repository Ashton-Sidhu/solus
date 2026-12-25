<script lang="ts">
  import { startupServers } from "../../contexts/mcp/startup.svelte";
  import { mcpPageRequest } from "../settings/lib/mcp-page-request.svelte";
  import { settingsHost } from "../settings/lib/settings-host.svelte";
  import { localApi } from "@solus/client-core/local-api";
  import {
    Bell as BellIcon,
    Settings as GearIcon,
    UserRound as UserIcon,
    Building2 as OrganizationIcon,
    ArrowUpRight as ExternalIcon,
    Check as CheckIcon,
    LogOut as LogOutIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { notificationBadgeLabel } from "@solus/client-core/notifications/presentation";
  import {
    accountStore,
    getWorkspaceContext,
    notificationHubStore,
    serversStore,
  } from "../../contexts";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import * as TooltipUI from "../ui/tooltip";
  import { Button } from "../ui/button";
  import { accountInitial, consolePageUrl } from "./lib/account-menu";

  const session = getWorkspaceContext();
  const account = $derived(accountStore.state);
  const signedIn = $derived(account.kind === "signed-in" ? account : null);
  const settingsOpen = $derived(session.router.at("settings"));
  const badgeLabel = $derived(notificationBadgeLabel(notificationHubStore.count));
  const offersSignIn = $derived(
    accountStore.isAvailable && !signedIn,
  );
  const signInLabel = $derived(
    account.kind === "unavailable" ? "Retry sign-in" : account.kind === "invalid" ? "Sign in again" : "Sign in",
  );
  const organizations = $derived(serversStore.organizations);
  const activeOrganizationName = $derived(serversStore.activeOrganizationName);
</script>

{#snippet utilityButton(
  label: string,
  shortcut: string | undefined,
  isActive: boolean,
  onclick: () => void,
  icon: typeof GearIcon,
  badge?: string | null,
)}
  {@const Icon = icon}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-current={isActive ? "page" : undefined}
          class="relative size-8 rounded-lg text-[color-mix(in_oklch,var(--foreground)_65%,transparent)] hover:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] hover:text-foreground pointer-coarse:tap-area {isActive
            ? 'bg-card text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),0_2px_6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] hover:bg-card dark:bg-[color-mix(in_oklch,var(--card)_94%,white)] dark:hover:bg-[color-mix(in_oklch,var(--card)_94%,white)]'
            : ''}"
          {onclick}
        >
          <Icon size={16} />
          {#if badge}
            <span
              class="pointer-events-none absolute -right-0.5 flex h-[13px] min-w-[13px] items-center justify-center rounded-full bg-(--solus-status-unread) px-0.75 text-[9px] leading-none font-semibold text-background tabular-nums ring-1 ring-sidebar {badge.length === 1 ? '-top-0.5' : '-top-1'}"
              data-testid="notification-unread-count"
              aria-hidden="true">{badge}</span
            >
          {/if}
        </Button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content side="right" value={{ label, shortcut }} />
  </TooltipUI.Root>
{/snippet}

{@render utilityButton(
  startupServers.count ? `Settings, ${startupServers.count} MCP startup issues` : "Settings",
  comboHint("global.settings"),
  settingsOpen,
  () => {
    const serverId = startupServers.firstHostWithIssues;
    if (!serverId) return session.showSettings();
    settingsHost.pick(serverId);
    mcpPageRequest.view = "startup";
    session.showSettings("mcp");
  },
  GearIcon,
)}
{@render utilityButton(
  badgeLabel
    ? `Notifications, ${badgeLabel} unread`
    : "Notifications",
  comboHint("global.toggle-notifications"),
  session.router.at("notifications"),
  () => session.toggleNotifications(),
  BellIcon,
  badgeLabel,
)}

{#if signedIn}
  <DropdownMenu.Root
    onOpenChange={(next) => {
      if (!next) requestInputFocus();
    }}
  >
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label={activeOrganizationName
            ? `Account: ${signedIn.identity.email}, organization: ${activeOrganizationName}`
            : `Account: ${signedIn.identity.email}`}
          class="size-8 rounded-lg text-[color-mix(in_oklch,var(--foreground)_65%,transparent)] hover:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] hover:text-foreground data-[state=open]:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] data-[state=open]:text-foreground pointer-coarse:tap-area"
        >
          <UserIcon size={16} />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      side="right"
      align="end"
      sideOffset={6}
      class="w-[min(15rem,calc(100vw-2rem))]"
    >
      <div class="flex items-center gap-2.5 px-2 pt-1.5 pb-2">
        {#if signedIn.identity.picture}
          <img
            src={signedIn.identity.picture}
            alt=""
            class="size-8 shrink-0 rounded-full object-cover shadow-[0_0_0_1px_color-mix(in_oklch,var(--foreground)_10%,transparent)]"
          />
        {:else}
          <span
            class="flex size-8 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklch,var(--primary)_16%,transparent)] text-sm font-semibold text-[color-mix(in_oklch,var(--primary)_80%,var(--foreground))]"
            aria-hidden="true">{accountInitial(signedIn.identity)}</span
          >
        {/if}
        <div class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-sm font-medium text-foreground"
            >{signedIn.identity.name ?? signedIn.identity.email}</span
          >
          {#if signedIn.identity.name}
            <span class="truncate text-xs text-muted-foreground">{signedIn.identity.email}</span>
          {/if}
        </div>
      </div>
      <DropdownMenu.Separator />
      {#if organizations.length > 0}
        <DropdownMenu.Label
          class="flex items-center justify-between text-xs font-normal text-muted-foreground"
        >
          Organization
          <span>{comboHint("global.switch-organization")}</span>
        </DropdownMenu.Label>
        {#each organizations as organization (organization.organizationId)}
          <DropdownMenu.Item
            data-testid="organization-option"
            data-organization-id={organization.organizationId}
            onSelect={() => serversStore.selectOrganization(organization.organizationId)}
          >
            <OrganizationIcon />
            <span class="flex min-w-0 flex-1 flex-col leading-tight">
              <span class="truncate">{organization.name}</span>
            </span>
            {#if organization.isActive}<CheckIcon class="ml-auto shrink-0" />{/if}
          </DropdownMenu.Item>
        {/each}
        <DropdownMenu.Separator />
      {/if}
      {#if signedIn.consoleUrl}
        {@const consoleUrl = signedIn.consoleUrl}
        <DropdownMenu.Item
          onSelect={() => void localApi.openExternal(consolePageUrl(consoleUrl, "account"))}
        >
          <UserIcon />
          Account settings
          <ExternalIcon class="ml-auto text-muted-foreground" />
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={() => void localApi.openExternal(consolePageUrl(consoleUrl, "organizations"))}
        >
          <OrganizationIcon />
          Organization settings
          <ExternalIcon class="ml-auto text-muted-foreground" />
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
      {/if}
      <DropdownMenu.Item onSelect={() => void accountStore.signOut()}>
        <LogOutIcon />
        Sign out
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{:else if offersSignIn && account.kind === "signing-in"}
  {@render utilityButton(
    "Signing in. Finish in your browser, or click to cancel.",
    undefined,
    false,
    () => accountStore.cancelSignIn(),
    XIcon,
  )}
{:else if offersSignIn}
  <DropdownMenu.Root
    onOpenChange={(next) => {
      if (!next) requestInputFocus();
    }}
  >
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label="Account: not signed in"
          class="size-8 rounded-lg text-[color-mix(in_oklch,var(--foreground)_65%,transparent)] hover:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] hover:text-foreground data-[state=open]:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] data-[state=open]:text-foreground pointer-coarse:tap-area"
        >
          <UserIcon size={16} />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      side="right"
      align="end"
      sideOffset={6}
      class="w-[min(15rem,calc(100vw-2rem))]"
    >
      <div class="px-2 pt-1.5 pb-2">
        <span class="text-sm font-medium text-foreground">Not signed in</span>
      </div>
      <DropdownMenu.Separator />
      <DropdownMenu.Item
        onSelect={() =>
          void accountStore
            .signIn()
            .catch((error) => toasts.error(error instanceof Error ? error.message : "Could not sign in."))}
      >
        <UserIcon />
        {signInLabel}
        <ExternalIcon class="ml-auto text-muted-foreground" />
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => session.showSettings("account")}>
        <GearIcon />
        Account settings
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
