# Vault

Status: PLAN. The decisions in §3 are signed off by the maintainer (2026-12-05,
revised the same day to a smaller first version). Work has not started, except
the member secret files fix in §11.

## 1. Problem

An agent that needs a credential calls `request_secret`, and the person types
the value each time. Solus keeps nothing between requests. A person cannot use
the credentials that are already in 1Password. Apps keep their own copy of each
secret (`apps/app-secrets.ts`), so a rotated key must be typed again in each app.

## 2. Vocabulary

| Term | Meaning |
| --- | --- |
| **Vault** | The credentials that the machine owner keeps on one host, for agents and apps. |
| **Vault item** | One credential in the vault: a name and one or more fields (for example `username`, `password`, `credential`, `one-time password`). |
| **Saved item** | A vault item whose values Solus keeps in `secretStore()`. Most people use only saved items. |
| **Linked item** | A vault item that holds a 1Password reference (`op://…`). The value stays in 1Password. The host reads it at each use. |
| **Binding** | The link from a declared app secret to a vault item and field. |
| **Always allow agents** | A setting on one item: `request_secret` gives the item with no card. |
| **Connection credentials** | The OAuth tokens and provider keys that Solus manages for connections and MCP servers. This is the current `Vault` class, renamed (§11 step 1). It is not part of the vault. |

Do not use "secret store", "password manager", or "keychain" for the vault.
`secretStore()` stays the name of the platform store in `platform/secrets.ts`.

## 3. Decisions

1. **Local only.** The vault belongs to the machine owner of the host
   (`isMachineOwner`). Guests, members, and sessions of other people get no
   access. Nothing syncs. Each host has its own vault.
2. **No scope.** Every item is available to all sessions and apps of the owner.
3. **Current delivery.** Agents get values only as they do now: a one-use
   `secretRef` for a Solus tool, or a private file for a shell command
   (`execution/sessions/secret-requests.ts`).
4. **1Password is optional.** Saved items are the main path. A person who
   connects 1Password can link items instead of copying them, or import them.
5. **One agent tool.** `request_secret` gets an item picker. There is no
   `use_secret` and no `list_secrets`. The person picks the item on the card.
6. **Apps bind declared secrets to items.** App code still reads `ctx.secrets`.
   An agent can ask for a binding through the `request_secret` card. The agent
   never picks the item.
7. **Deployments.** Values are resolved at push time (as now), and a deployment
   pushes again automatically when a bound item changes. The setting "Update when
   secrets change" is on by default for a new deployment.
8. **Names.** The current `Vault` class becomes `ConnectionCredentials`. The
   name Vault goes to this feature.
9. **No encryption of our own.** Each saved item is one `secretStore()` entry,
   as app secrets and provider keys are now.
10. **`secretStore()` gets keychain and libsecret backends** for the standalone
    server, for all secrets.
11. **Bindings live in the current app secret entry.** There is no bindings
    table.
12. **In the first version:** 1Password service account, 1Password desktop
    sign-in, and import from 1Password (with the SDK) and from CSV files.
13. **After the first version:** export and restore of saved items, and a
    "Check now" button for the watcher.

## 4. Storage

### 4.1 Items

New host table `vault_items` (`db/host-tables.ts`, `defineTable`). It holds no
values.

| Column | Type | Note |
| --- | --- | --- |
| `id` | text | Primary key |
| `organization_id` | text | Always `local` (`data/scope.ts` rule) |
| `name` | text | Unique. Shown on cards and in pickers. |
| `kind` | `saved` \| `linked` | |
| `reference` | text, null | Linked: the `op://vault/item` reference |
| `field_names` | JSON array | Names only |
| `always_allow_agents` | boolean | Default false |
| `source` | `manual` \| `request` \| `1password-link` \| `1password-import` \| `csv-import` | |
| `source_updated_at` | integer, null | Linked: the 1Password `updatedAt` of the item at the last read |
| `created_at`, `updated_at` | integer | |

The values of a saved item are one `secretStore()` entry, `vault-item-<id>`,
holding `{ fields: { [name]: value } }`. A delete removes the row and the entry.

### 4.2 `secretStore()` backends

`secretStore()` (`platform/secrets.ts`) chooses one backend at start:

| Host | Backend |
| --- | --- |
| Desktop app | `ElectronSecretStore` (`safeStorage`), as now |
| Standalone on macOS | New `KeychainSecretStore`, through `/usr/bin/security` |
| Standalone on Linux with a running Secret Service | New `LibsecretSecretStore`, through `secret-tool` |
| Any other host | `FileSecretStore` (a `0600` file), as now. The Vault page shows "Key protection: file only". |

Rules for the new backends:

- **Never put a value in process arguments.** `secret-tool store` reads the value
  from stdin. For the keychain, send the command to `security -i` on stdin, and
  encode the value as base64 so that quoting cannot break it.
- **Old file entries still work.** `loadJson` reads the backend first, then the
  old file. `saveJson` writes the backend and removes the old file. So each
  entry moves on its next save.
- **`canSave()` is true only when the backend answered at start.** If not,
  `secretStore()` uses `FileSecretStore`.

## 5. 1Password

### 5.1 Sign-in

| Mode | How | Where it works |
| --- | --- | --- |
| Service account | The person pastes a service account token on the Vault page. It is kept in `secretStore()` as the entry `onepassword`, which holds the mode and the token (or, for desktop sign-in, the account name). The host calls `createClient({ auth: token, integrationName: 'Solus', integrationVersion })`. | Every host, every client, and unattended runs |
| Desktop app sign-in | The host calls `createClient({ auth: new DesktopAuth(accountName), … })`. The person must turn on the SDK integration option in the 1Password app. | Only where the 1Password app runs on the host and the person sits at it. On a remote host the prompt shows on a machine that the person cannot reach, so the read fails, and the Vault page says why. |

Connecting has no dialog. The 1Password card on the Vault page (and the
1Password row of an empty vault) opens a short form in place, and the host
chooses the method:

- **At the host, with the 1Password app installed.** The host finds the app's SDK
  library (the paths that the SDK looks in) and lists the app's accounts with
  `op account list --format=json` when the `op` command is on its path. The
  vault list gives them as `onePasswordApp` only to a client at the host
  (`principal.via === 'local'`), and only while 1Password is not connected. The
  account list is kept for 5 minutes. With one account, "Connect with 1Password" signs
  in at once, and 1Password asks the person to approve. With more accounts, the
  person picks one. With no `op`, the person types the account name. "Use a
  service account token" is a link under the form.
- **At the host, with no 1Password app.** The vault list says so
  (`onePasswordApp.installed` is false). The form first offers the app: "Get
  1Password" opens the download page, and "I installed it" looks again. The
  host checks for the app at each vault list; it keeps only the account list
  for 5 minutes. "Use a service account token" is a link under the form.
- **Anywhere else.** The form takes a service account token. A pasted `ops_…`
  token connects with no other step. A link opens the 1Password page that makes
  a service account. On the phone, "Paste token" reads the clipboard and
  connects.
- **Connect again.** For a desktop sign-in that stopped answering, "Connect
  again" signs in again with the same account, at once.

Escape closes the form. An error shows in the form.

Facts about the SDK (checked in `@1password/sdk` 0.6.0, the `latest` and
`stable` tag on 2026-12-05):

- **One package for both modes.** `DesktopAuth` is in the released package. The
  `op` CLI is not necessary.
- **Desktop sign-in loads a library of the 1Password app into the Solus server
  process.** The SDK calls `process.dlopen` on `libop_sdk_ipc_client` from the
  1Password app folder. The desktop app already has
  `com.apple.security.cs.disable-library-validation`
  (`resources/entitlements.mac.plist`), so macOS permits the load. Checked at
  build time: the SDK core loads in Node 25, Bun 1.3, and Electron 44, and
  with no 1Password app on the host desktop sign-in fails with "1Password
  desktop application not found". The Vault page then says that the app is not
  installed or its SDK option is off. Not checked: an approval with a real
  1Password app, because the developer's account must not be used.
- **Approval.** 1Password approves each process with Touch ID, Windows Hello,
  system authentication, or the account password. The approval ends after 10
  minutes with no use, and when the person locks 1Password.
- **The service account core is WebAssembly** (`@1password/sdk-core`, about 15
  MB). It needs no native module.

### 5.2 Reads

- **Picker.** `vaults.list` and `items.list` give item titles, categories,
  websites, and `updatedAt`. They give no field names and no values.
- **Fields.** When the person picks an item, the host calls `items.get` to show
  its field names. `items.get` also returns values, so the host keeps the result
  only in memory and sends only the field names to the client.
- **Link.** The host makes a linked item with the `op://` reference. It does not
  copy the value.
- **Use.** The host reads the item with `items.get` at the moment of use and
  takes the field by its name. A one-time password field gives its current
  code, never its seed. The value stays only in memory for that use. Apps keep
  the value in memory until the vault says that the item changed (§8.2).
- **Changes.** The watcher (§8.2) compares `updatedAt` from `items.list` with
  `source_updated_at`. This reads no values.
- **Rate limits.** 1Password gives service accounts hourly and daily limits. Each
  read must have a reason (a use, a reveal, or the watcher). The watcher calls
  `items.list` once for each 1Password vault, not once for each item.

### 5.3 Import

There are two ways to import. Each item becomes a saved item: a copy of its
values. A later change in 1Password does not change the copy. Link an item to
keep it current.

- **From 1Password.** When 1Password is connected, the client shows the picker
  list (§5.2) with checkboxes, grouped by 1Password vault. An item that is
  linked now starts unchecked. The client sends the chosen item ids with
  `vaultImport` (`source: "1password-import"`), in batches of 20. The host
  reads each item with the 1Password SDK (`items.get`) and saves its fields and
  notes. No values cross the client connection. There is no `.1pux` file
  import: the SDK reads the same items.
- **From a CSV file.** The client parses the file and shows a list with
  checkboxes. It sends the chosen items with `vaultImport`
  (`source: "csv-import"`), in batches of 100. The file never goes to the host.
  The parser is `packages/client-core/src/vault-import.ts`. CSV files from
  1Password, Bitwarden, LastPass, Chrome, and Safari are read by their header
  names.

Rules for both:

- A one-time password is not imported. A saved item has no codes, and the seed
  is a credential that an agent must not get. Link the item from 1Password to
  use its codes.
- An item with no value to keep is counted as skipped and left out. An archived
  CSV item is in the list, not chosen.
- A name that is taken gets a number: `GitHub (2)`.

## 6. Agents

`request_secret` changes. Each entry of `secrets` gets new fields:

| Field | Meaning |
| --- | --- |
| `optional` | Set to `true` to let the person leave this entry blank. Entries are required by default. |
| `item` (optional) | The name of the item that the agent expects, for example "Stripe". The card selects it if it exists. |
| `delivery` | `ref` (default) and `file` stay. New: `app`, which binds the chosen item to an app secret (§7.2). |
| `app`, `appSecret` | With `delivery: "app"` only: the app and the declared secret name. |

The card:

- The card marks optional entries. Save needs at least one value or selected
  item. A blank optional entry sends only `{ skip: true }` in its position.
  The host checks that the entry was optional and omits it from the result.
  It creates no reference, file, binding, or vault item for that entry.
  An explicit decline still sends `null`. The person can decline all entries.
- For each entry, the person picks a saved item, a 1Password item when
  1Password is connected, or types a value. A typed value has "Save to vault"
  with a name.
- The keyboard works as on the current card: arrow keys in the picker, Enter to
  submit.

Without a card:

- If an entry names an item that is set to "Always allow agents", and the session
  belongs to the machine owner, the host gives that entry at once.
- If every entry is resolved this way, no card shows. This makes automations and
  webhook sessions work.
- "Always allow agents" does not apply to `delivery: "app"`. The person always
  picks the item that an app gets.

The result is the same as now, plus `item` (the name of the item that was used),
and two statuses: `bound` (app delivery) and `failed` (the item could not be
read, with the reason). The delivery code does not change.

A typed value with "Save to vault" still goes to the agent when the save fails
(for example a name that is taken). The card refuses a taken name first.

`runtime-instructions.ts` (`SECRET_REF_INSTRUCTIONS`) gets one sentence: give
`item` when the credential has an obvious name.

## 7. Apps

### 7.1 Bindings

The current `app-<appId>` entry in `secretStore()` changes from
`{ [name]: string }` to `{ [name]: { value } | { item, field } }`. A plain string
from before the change reads as `{ value }`.

When an app runs (`run()` in `apps/apps.ts`):

1. For each declared secret, the host reads its binding or its typed value.
2. A linked item is read from 1Password. A saved item is read from
   `secretStore()`.
3. The values go to the runner as `secrets`, as now. App code reads
   `ctx.secrets`. App code does not change.
4. The run signature already hashes the values, so a new value reloads the app.

If a bound item cannot be read, the app does not start. The Manage page names
the secret and the reason.

"Used by" on the Vault page scans the app entries. An app has at most 32
secrets.

### 7.2 Agent asks for a binding

An agent that builds an app calls `request_secret` with `delivery: "app"`,
`app`, and `appSecret`. The card says "App Billing wants a value for
STRIPE_KEY", and the person picks the item. The result is `{ status: "bound" }`.
The app tool result that lists missing secrets (`app-tools.ts`) tells the agent
to use this, not to send the person to the Manage page.

### 7.3 Manage page

The Secrets section of the app Manage page shows the picker for each declared
secret: an item, or a typed value. It shows the item name and kind, never the
value.

## 8. Deployments

### 8.1 Push

`published()` resolves each binding and gives the values to
`apps/deployments/app-deployments.ts`, which puts them in the container
environment (`appSecretEnvName`), as now. The `secretsDigest` rule does not
change: a new digest makes the container again.

### 8.2 Changes

| Item kind | How the host sees a change |
| --- | --- |
| Saved | At once, when the person saves the item |
| Linked | The watcher calls `items.list` every 15 minutes and at each host start, and compares `updatedAt`. It runs only when 1Password is connected. |

When a bound item changes:

| Where the app runs | Result |
| --- | --- |
| Locally | The app reloads (§7.1 step 4). |
| Deployment, "Update when secrets change" on (default) | The host pushes again. The container is made again. |
| Deployment, setting off | The Manage page shows "A secret changed. Publish again to send it to the copy." |

Rules:

- Several changes found together give one push. The push waits 2 seconds for
  more changes.
- The push sends the version that is published, not a newer active version. A
  deploy in Solus is not a publish.
- A failed push leaves the old container running. The deployment shows "Secret
  update failed" and the reason. The next change or check tries again.
- The setting is on the deployment record, next to `secretsDigest`.

## 9. Contracts

New RPC methods (`packages/contracts/src/rpc.ts`, a new `vault-handlers.ts`):

| Method | Purpose |
| --- | --- |
| `vaultList` | Items (name, kind, field names, "Always allow agents", source, used by), and the 1Password state. No values. |
| `vaultItemSave` | Make or change an item: saved values, a link, a rename, or "Always allow agents" |
| `vaultItemDelete` | Delete an item. Refused while an app binds it, with the app names. |
| `vaultItemReveal` | The value of one field, for the machine owner only |
| `vaultOnePasswordConnect`, `vaultOnePasswordDisconnect` | Service account or desktop sign-in |
| `vaultOnePasswordItems` | The picker list (§5.2) |
| `vaultImport` | Saved items: 1Password item ids that the host reads with the SDK, or items from a CSV file that the client parsed, in batches (§5.3) |

Changed: `appSecretSet` takes a value or a binding. The deployment record gets
`updateOnSecretChange`.

New event topic `vaultChanged`: an item was made, changed, or deleted, or the
1Password state changed. It holds no values.

Every method refuses a person who is not the machine owner.

## 10. Clients and providers

| Surface | Work |
| --- | --- |
| Desktop and web | Settings → Vault: the item list, add, edit, delete, reveal, "Always allow agents", 1Password connect, import, and the key protection line. `vault.store.svelte.ts` owns the list and listens to `vaultChanged`. The picker in `SecretRequestCard.svelte` and on the app Manage page. |
| Mobile | The same Vault capability in settings, and the picker in `apps/mobile/src/features/threads/SecretRequestCard.tsx`. Also the app secrets picker if the mobile app shows the Manage page. Check this at build time. |
| Claude and Codex | Both reach `request_secret` through the Solus MCP endpoint (`agent-tool-endpoint.ts`). There is no difference between them. |
| Local and remote | Values cross the client connection only for reveal and for typed or imported values, over IPC or the authenticated WebSocket. CSV files are parsed in the client. A 1Password import sends item ids only; the host reads the values. |

States to show:

- Loading.
- Empty vault.
- 1Password not connected (an option, not an error).
- 1Password cannot be reached.
- Desktop sign-in on a remote host.
- An item that apps use.
- Key protection: file only.
- The host is offline.
- No item matches the search or the filter.

The item list on desktop and web is made for a vault of hundreds of items:

- A search field (`/` puts the cursor in it) finds an item by its name, its
  field names, or the apps and app secrets that use it. The matching part of the
  name is bold.
- Filter chips show a count for each filter: All, Saved, 1Password, Used by
  apps, and Always allowed. The counts follow the search.
- One flat list, with no letter headers. It sorts by name, or by the last change
  (`updatedAt`). The host does not record when an item was last used, so the
  list has no "last used" column.
- Each row has a checkbox, as the task and pull request lists do (`ListSelection`,
  `ListBulkBar`). `x` selects the row, Shift-click selects a range, `⌘A` selects
  all shown items, and Escape clears the selection.
- The bulk bar has "Always allow", "Ask each time", and "Delete". A bulk delete
  keeps the items that apps use, and says so. Deleting a linked item removes the
  link only; the item stays in 1Password.
- A click on a row opens the item in a side sheet: its fields with reveal and
  copy, "Always allow agents", the apps that use it and the secret each one
  gets, and Edit (Rename for a linked item) and Delete. Delete is off while an
  app uses the item, and the sheet names the apps.
- Above the list, two cards show where the values are: the key protection of
  the host, and the 1Password connection with its count of linked items. The
  1Password card has Connect (the form in §5.1 opens in the card), or Link
  item with Import items and Disconnect in its menu.
- An empty vault shows how an agent uses an item, then three ways to start: add
  an item, connect 1Password (or link an item when it is connected), and import
  a CSV file.

## 11. Steps

1. **Rename.** `Vault` → `ConnectionCredentials`, `vault()` →
   `connectionCredentials()`, and the folder `vault/` →
   `connection-credentials/`. Update the Codebase Map in `CLAUDE.md`. Solus Cloud
   keeps `vault_credential` and `/v1/vault` until a separate cloud change.
2. **`secretStore()` backends.** Keychain and libsecret (§4.2).
3. **Vault items.** `vault_items`, saved values, the contracts, and the Vault
   page on desktop, web, and mobile.
4. **`request_secret`.** The picker, "Save to vault", "Always allow agents", and
   `delivery: "app"`.
5. **Apps.** Bindings in the app entry, `run()`, and the Manage page picker.
6. **Changes and deployments.** §8.2 and `updateOnSecretChange`.
7. **1Password service account.** Sign-in, the picker, links, reads, and the
   watcher.
8. **1Password desktop sign-in.** `DesktopAuth`, and the load check in Electron
   and the standalone server.
9. **Import.** From 1Password with the SDK, and from CSV files.

Done with this plan (2026-12-05): at boot the host deleted only its own secret
files folder, not the member folders, and the 24-hour timer is only in memory.
So a member's file written before a restart was never deleted. Boot now also
calls `removeMemberSecretFiles` (`execution/seats/acting-identity.ts`). It
removes `<member secrets>/secret-files` as each member OS user, or
`<seats>/home/*/.solus/secret-files` when the host has no member users.

## 12. Verification

Focused tests in `tests/unit/` (CLAUDE.md rule 6): `keyring-secret-store`,
`vault-items`, `vault-secret-request`, `secret-request`, `vault-import`,
`vault-pickers`, `app-deployments` (the push on a change), and
`acting-identity` (member secret files). They cover:

- Each `secretStore()` backend:
  - save, load, and remove
  - an old file entry that moves on save
  - the fallback to `FileSecretStore` when the backend does not answer
  - no value in process arguments
- Saved items: save, rename, delete, and a delete refused while an app binds the
  item.
- `request_secret`:
  - "Always allow agents" with no card
  - a mixed card with some entries resolved
  - a refusal for a person who is not the machine owner
  - `delivery: "app"`
- `run()` with a linked item, a saved item, a typed value, an old plain string,
  and an item that cannot be read.
- Changes:
  - one push for two changes
  - a failed push that keeps the old container
  - the setting off
- Import from 1Password with a client in memory, and of sample CSV files made
  for the test, never a real export.

Use a temporary `SOLUS_DATA_DIR`. The 1Password tests use a client in memory; no 1Password account was used. Never use the
live data folder, the login keychain of the developer, or a personal 1Password
account. Test the keychain backend with a temporary keychain file.

## 13. Limits

- **An agent with file delivery can read the value.** This is the current
  behavior. The vault does not change it.
- **The keychain and libsecret protect against disk copies, not against an agent
  of the same OS user.** The keychain item that `/usr/bin/security` makes trusts
  that tool, so `security find-generic-password -w` reads it. libsecret gives the
  value to any process of the user while the collection is unlocked. Only the
  desktop app binds the key to a signed app.
- **Saved items are lost with the host** until export exists. On desktop, Time
  Machine and Migration Assistant move the login keychain with the data.
- **A service account can read whole 1Password vaults.** The person should give
  it a 1Password vault that holds only what Solus needs.
- **Deployments keep values in the container environment**, as now.

## 14. Not in this plan

- Export and restore of saved items, and "Check now" (after the first version).
- Sync between hosts, and organization or team scopes.
- An egress proxy, placeholders, credential helpers, or short-lived credentials.
- Webhook bindings. A webhook still takes a `secretRef`, which can now come from
  a vault item.
- MCP server environment values. They stay in connection credentials.
- Touch ID before reveal.
