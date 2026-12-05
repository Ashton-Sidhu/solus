# Settings host scope

Settings has one host menu, **On {host}**, at the top right of a page of host settings. Its default is **All servers**. This follows T3 Code's scoped settings (`apps/web/src/components/settings/SettingsScopeContext.tsx`, `scopedSettings.ts`, `SettingsScopeNotice.tsx`). Solus mobile already uses T3's mobile model (a set of environments, all by default) and does not change.

On desktop and web, open **Appearance → Sidebar places → Choose… → Hide on this device** to hide or restore a place. The sidebar context menu has the same controls. **Reset device visibility** removes the device's hides and uses your personal sidebar choices again. Personal visibility and order still follow the account when signed in and the home host when signed out. Settings remains available from the sidebar footer.

On mobile, open **Settings → Navigation tabs** to hide or restore Pull requests and Issues. If you hide one, the other can use their shared slot. **Reset visibility** restores both choices. Usage is under **Settings → Agents**.

## Vocabulary

- **Host scope**: all servers, or the one server that the person picked. `settingsHost` (`components/settings/lib/settings-host.svelte.ts`) holds it: `isAllServers`, and `serverId`, the last server picked. `pick(serverId | null)` changes it. Another surface that opens Settings for one host (a host's Connections page, the devices pane, the custom server form) picks that host.
- **Servers in scope**: the connected servers in Settings order (the host of the current session, then this device's host, then the rest), or the one picked server. The first one is the **primary server**.
- **Host settings**: what a host owns about itself (`HostConfig` in `packages/contracts/src/host-config.ts`) and the records it keeps (webhooks, MCP servers, skills, integrations, paired devices, tools). Personal settings and device settings are not host settings. They never take All servers.

## How each page follows the scope

`settingsHostPage(tab)` (`components/settings/lib/settings-scope.ts`) gives each page one of three kinds:

| Kind | Pages | With all servers |
|---|---|---|
| `values` | Host, Telemetry | One control for each host setting. It shows the primary server's value and **Mixed** when a server differs. A change sets every server in scope. A lock on any server locks the control, because the change goes to every one. |
| `grouped` | Tools, MCP, Skills, Integrations, Devices, Webhooks | Each server under its name, the primary first (`SettingsServerGroups.svelte`). The Webhooks page keeps one list, with the host on each row, and shows the rows of the servers in scope: it has no Host filter of its own. |
| `one-server` | Every other page with a host: General, Sessions, Source control, Providers, Voice, Sharing & access, Solus Cloud, Policy, and the personal pages that a signed-out host keeps | The menu has no All servers. With all servers in scope, the page shows the primary server. |

On a `values` page, a section that belongs to one server shows **Choose one server…** with a button for each server (`SettingsChooseServer.svelte`), as T3's scope notice does:

- **Published apps** (Host): the apps and their Tailscale key are one server's.
- **OpenTelemetry export** (Telemetry): one endpoint and its secret headers on one server.

`SettingsMixedBadge.svelte` is the Mixed mark. A Mixed switch is drawn off; a Mixed number field is empty with the placeholder "Mixed".

## The host settings on `values` pages

| Setting | Store | Note |
|---|---|---|
| Preview tunnel | `hostSettingsStore.previewTunnelEnabled` | Only the servers that have the setting (older hosts do not). Needs `host.admin` on every server. |
| Archived automation and unfiled recording retention | `automationRetentionStore`, `recordingRetentionStore` | A number from 1 to 3650 days. |
| Hold webhooks while offline | `webhooksStore.hostSettings` | Organization cloud machines with a cloud route. |
| Share anonymous analytics from the server | `hostSettingsStore.analyticsEnabled` | The device's own analytics choice stays one switch, for this device. |

## Decisions

1. **One choice, as T3 web.** The menu picks all servers or one server, not a subset. Desktop and web follow T3 web; mobile follows T3 mobile.
2. **The scope is client state, not the address.** Solus Settings links are paths (`settings/<tab>/…`). Sharing & access and Solus Cloud still name their host in the link, and a link with a host shows that host.
3. **Lists group by server.** A list page shows each server's own page under its name, not one merged list, so each list keeps its own add, search, and empty states. A request that opens the MCP add dialog goes to the primary server.
4. **Personal pages keep their host.** A signed-out host keeps the person's settings, so those pages still show one host, which is the primary server under all servers.
