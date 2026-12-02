# Atlassian through the Teamwork Graph CLI

Status: built and tested by unit tests (December 2026, §15): the server, the contract, and the UI on desktop, web, and mobile. Not yet seen in a running app, and not yet run end to end with a real Atlassian site.

## 1. Problem

Some organizations do not permit the loopback callback that the Atlassian Rovo
MCP server needs for sign-in. A person in such an organization cannot connect
Atlassian in Solus.

Atlassian's Teamwork Graph CLI (`twg`) signs in with an OAuth device code, so
it needs no callback. It has no MCP mode. Solus wraps it: Solus installs the
CLI on the host, signs the person in, and gives agents an MCP server whose
tools run the CLI.

Facts in this plan come from `twg` 1.4.8 on macOS, read from its help, its
structured output, and its bundled code. §9 lists what is not verified.

## 2. Vocabulary

- **Atlassian CLI** — the `twg` binary that Solus installs on a host. Not "TWG"
  in the UI.
- **Atlassian CLI server** — the Solus MCP server `solus:atlassian-cli` that
  runs the CLI.
- **Connection method** — how the one Atlassian entry connects: **Rovo MCP
  server** or **Atlassian CLI**.
- **Sign-in method** — how the CLI signs in: **OAuth** (default) or **API
  token** (fallback).
- **CLI home** — one person's directory for the CLI on one host: its
  configuration, cache, and encrypted credentials.
- **Command catalog** — the list of CLI commands with their access (`read`,
  `mutation`, `unknown`), read from the installed binary.
- **Rovo commands** — the CLI's "Enriched" commands, which use Rovo credits.

## 3. Decisions

1. **One Atlassian entry.** Settings → MCP shows one Atlassian row. Its connect
   dialog starts with the connection method. Each method is its own integration
   record; a person can connect both.
2. **A Solus MCP server, in the host process.** The gateway treats it as it
   treats Google Forms: tool lists, approval, tool switches, the project
   switch, and the connect card need no new path
   (`integrations/upstream-session.ts`).
3. **Three tools, not 734.** `atlassian_help`, `atlassian_read`,
   `atlassian_write` (§5). The agent finds a command with help, then runs it.
4. **OAuth by default.** Solus runs `twg login`, shows the code, and opens the
   link on the client. The person approves in the browser and pastes nothing.
   The CLI keeps and renews the token in the CLI home.
   This sign-in is for one host. The token is in the CLI home, not in the
   vault, so the account cannot carry it: a person signs in again on each host
   and on a new cloud machine. The API token does not have this limit. The
   better path is in §8, decision 3.
5. **API token is the fallback.** The person creates a token at Atlassian and
   pastes it into Solus with their email and site. Solus keeps it in the vault
   and gives it to each call as `TWG_USER`, `TWG_TOKEN`, and `TWG_SITE`. Solus
   does not run `twg login --pat`: the environment path needs no terminal and
   keeps the token in the vault.
6. **Solus installs the CLI; the app does not contain it.** The host downloads
   the binary for its platform from Atlassian's release manifest and checks its
   SHA-256 against Atlassian's list. No license was found that permits
   redistribution, and each binary is 107 MB. The install starts when the
   person chooses the Atlassian CLI as the connection method; the person never
   installs it by hand. It works on each platform that Atlassian has a build
   for: macOS, Linux, and Windows, on arm64 and x64.
7. **A tested version, and updates with no new build.** A first install gets
   the version this build was tested with. After that the host follows the
   version that Solus publishes as tested, and Atlassian's own minimum (§16).
   Solus never runs `twg upgrade`: the host installs each version itself, with
   the checksum.
8. **One CLI home for each person.** `TWG_CONFIG_DIR` and `TWG_CACHE_DIR` point
   into `<data dir>/atlassian-cli/<person key>/`. The CLI's encrypted store is
   on (`TWG_SECRET_STORE=keychain`) with a root key that Solus makes and keeps
   in the vault (`TWG_AUTH_STORAGE_KEY`), so the files alone do not give the
   token.
9. **An agent never gets the credential.** The tools start the CLI as an
   argument list with a clean environment. No shell. The control-plane commands
   and `env` are refused (§5).
10. **Rovo commands are off by default.** `TWG_COMMAND_SURFACE_RESTRICTION` is
    `basic-v1` until the person turns Rovo commands on.
11. **Both providers.** Claude and Codex get the server through the gateway. No
    provider-specific work.
12. **CLI telemetry is off.** Each call and the login run with
    `DO_NOT_TRACK=1`.
13. **Solus owns the site choice.** The connect dialog always has a site step
    when the account has more than one site, and the connected row can change
    the site with no new sign-in (§6).

## 4. The parts

All server code is under `packages/server/src/integrations/atlassian-cli/`.

| File | Owns |
| --- | --- |
| `cli-runtime.ts` | The installed binary: status, download from the manifest, checksum, the pinned version. Same shape as `browser/browser-runtime.ts`. |
| `cli-home.ts` | One person's CLI home and the environment of each call (decisions 8 to 10). |
| `cli-run.ts` | One CLI call: spawn with no shell, time limit, output limit, stop signal, and the structured answer or error. |
| `command-catalog.ts` | The CLI's help index (`twg help --all -o jsonl`), read once for each version and restriction. The refusal rules. |
| `cli-login.ts` | The OAuth sign-in: `twg login` in a pseudo-terminal, the code and link it prints, its prompts, cancel, and the result. |
| `atlassian-cli-server.ts` | The Solus MCP server and its three tools. |

`SolusServerDefinition` (`solus-servers/solus-server.ts`) is built for OAuth
and `fetch` to vendor hosts. It gets a second kind whose tools receive a
process context (`run(args)`, `signal`) in place of `fetch`. The first kind
does not change.

### Environment of each call

```text
TWG_CONFIG_DIR, TWG_CACHE_DIR      the person's CLI home
TWG_SECRET_STORE=keychain          with TWG_AUTH_STORAGE_KEY from the vault
TWG_AGENT_HOST=solus
TWG_COMMAND_SURFACE_RESTRICTION    basic-v1, or full-v1 with Rovo commands on
TWG_BACKGROUND_UPDATE_CHECK=0
DO_NOT_TRACK=1                     decision 12
TWG_SITE                           the site of the connection, or of the call
TWG_USER, TWG_TOKEN                API token sign-in only
HOME, TMPDIR                       inside the CLI home
```

From the host's environment, only the proxy and certificate variables are
passed (§12.3). A company network can need them.

## 5. The tools

| Tool | Runs | Approval |
| --- | --- | --- |
| `atlassian_help` | `twg help <terms>` and `twg help describe <path>` | none, read-only |
| `atlassian_read` | a command whose access is `read` | none, read-only |
| `atlassian_write` | a command whose access is `mutation` | asks first |

- The input is `{ command: string[], args?: string[], site?: string }`. The
  tool adds `-o json --output-summary none`.
- The command must be a runnable command in the command catalog, and its access
  must match the tool. The help index of `twg` 1.4.8 has 984 entries: 734
  runnable commands (384 read, 350 mutation) and 250 namespaces. §12.1 has the
  rules.
- Refused in each tool: `login`, `logout`, `setup`, `consent`, `auth`, `env`
  (it prints credentials), `upgrade`, `uninstall`, `upkeep`, `skills`, `cache`,
  `completion`, `admin`, and `submit-feedback`.
- Refused options: `--user`, `--profile`, `--output-file`, and each option that
  reads or writes a local file. Files are a later step, bound to the session's
  folders.
- An answer larger than the tool result limit is cut, with a note to ask for
  fewer fields (`--select`).
- A structured error `AUTH_REQUIRED` or `AUTH_INVALID` marks the connection as
  "needs sign-in", and the agent gets the connect card.

## 6. Sign-in

### OAuth

1. The client asks the host to start a sign-in. The host starts `twg login` in
   a pseudo-terminal with the person's environment.
2. The CLI prints `Visit: <link>` and `Code: <code>`. The host sends both to
   that client in a targeted event.
3. The host answers "no" to the CLI's "Open in browser?" prompt. The client
   opens the link itself (`localApi.openExternal`), because the CLI would open
   a browser on the host.
4. The person approves at Atlassian. The CLI completes; the host answers the
   site picker from the person's choice in the dialog.
5. The host runs `twg whoami -o json` for the connection label.

Tested with `twg` 1.4.8 on macOS:

- `script -q /dev/null twg login` with its input from a pipe gives the CLI the
  terminal that it needs.
- The login must run in text mode. With `TWG_AGENT_DEFAULTS=1` the CLI refuses:
  "Interactive auth prompting is unavailable with structured output". The host
  does not set that variable (§11).
- The byte `n` answers "Open in browser?". The CLI then prints "Waiting for
  authentication in browser...".
- The CLI draws its prompts one character at a time, so the host must remove
  the terminal control codes and the spacing before it matches text. The
  `Visit:` and `Code:` lines are plain.
- macOS `script(1)` takes its input only from a terminal or a real pipe. Node
  gives a child a socket, and `script` then fails ("Operation not supported on
  socket"); a FIFO fails in the same way. So the host starts a shell that puts
  `cat` and a pipe before `script`, reports the exit code on standard error,
  and ends its own process group (`pty.ts`).

### The site

The site step is a requirement (decision 13).

1. After the sign-in, the host reads the person's sites from the CLI
   (`twg access -o json`: name, address, cloud ID, organization).
2. One site: the dialog takes it and shows it in the done step. More than one:
   the dialog shows the "Choose site" step with a list, and the person picks.
3. Solus keeps the chosen site on the connection and gives it to each call as
   `TWG_SITE`. The connected row shows the site and can change it. No new
   sign-in is needed.
4. A tool call can name another site of the same list for that one call
   (`site` in the input). A site that is not in the list is refused.

For an account with more than one site, `twg login` shows its own list prompt.
The host accepts the first entry to let the login complete, because Solus asks
the question itself in step 2. The alternative, `twg login --site <site>`,
needs the site before the sign-in, so the person must type it.

Cancel stops the one child that the host started, by its captured PID. Sign out
runs `twg logout` (it revokes the token), then removes the CLI home and the
root key.

### API token

`checkAtlassianApiToken` (`contracts/atlassian-api-token.ts`) already checks a
site, an email, and a token. The dialog opens Atlassian's API token page, takes
the three values, checks them, and keeps them in the vault.

### Contract

- `IntegrationAuth` gets a kind `cli` with its sign-in methods.
- RPC: start a CLI sign-in, cancel it, give an API token, read the CLI runtime
  status, install the CLI.
- Events, targeted to the client that asked: the sign-in code and link, the
  install progress, and the result.

## 7. Surfaces

- **Desktop and web** (`packages/workspace-ui`): the connection method picker,
  the install step and the sign-in step in the connect timeline
  (`settings/lib/connect-timeline.ts`), the code card, the token form, the
  connected row, and the same card in a conversation. State is in the MCP
  store.
- **Mobile** (`apps/mobile`): the same steps in React Native.
- **Remote host and cloud machine:** the device code needs no route from the
  browser to the host, so the flow is the same. A cloud machine uses the Linux
  binary.
- **Windows host:** the whole flow must work (decision 6). The install and the
  tool calls need no terminal. The OAuth sign-in runs through the ConPTY
  script (§14).

The saved mock-up "Atlassian CLI connect flow" shows the four states. The
saved diagram "How the Atlassian CLI server works" shows the setup sequence,
the state of each step, and the path of a tool call.

## 8. Decisions that are open

1. **The pseudo-terminal.** Decided: no native module. On macOS and Linux the
   host runs `script(1)`. On Windows it runs a PowerShell script that calls
   the Windows pseudo-console API (ConPTY) through `Add-Type`. Both give the
   host plain pipes: the screen text out, keys in. Tested on macOS (§11) and
   on Windows 11 (§14).
2. **CLI telemetry.** Decided: off (decision 12).
3. **Delegated OAuth.** The CLI accepts a token from an embedding host
   (`TWG_OAUTH_ACCESS_TOKEN`), and Atlassian's FAQ says it "supports delegated
   OAuth for embedding applications that own the credential lifecycle". With an
   OAuth client of its own that Atlassian permits for the device grant, Solus
   would run the sign-in itself and keep the token in the vault. That removes
   the pseudo-terminal, the screen reading, the Windows gap, and the one-host
   limit of decision 4. Solus must not use the CLI's own client ID.

   Atlassian's public documentation gives no path to this (read December
   2026). The FAQ sentence above is all it says about delegated OAuth: no
   requirements, no registration, no named embedding application. An OAuth app
   from the developer console "currently supports the code grant flow only",
   which needs a callback. So this needs a direct answer from Atlassian. Until
   then, `cli-login.ts` is the only part that this would replace.

## 9. Not verified

- The site step (§6), which needs an account with more than one site: the text
  of the CLI's list prompt at login and that Enter accepts its first entry,
  that `twg access` lists each site, and that `TWG_SITE` changes the site of a
  call for an OAuth sign-in. With one site the CLI selects it and asks nothing.
- Jira and Confluence commands. The test site had only Loom, so only
  `whoami`, `access`, and `notifications` gave data.
- The encrypted store on Linux.
- That the CLI renews an OAuth token by itself during a normal call.
  Atlassian's documentation says that it does. `twg auth refresh` is the
  fallback and is tested (§11).
- That `twg logout` revokes the token at Atlassian. The test confirmed only
  that the CLI home no longer has it.
- A scoped API token with `TWG_TOKEN`.
- The terms that cover use of the CLI by another product, and Atlassian's rule
  that apps which collect API tokens "don't comply" (the OAuth 2.0 (3LO) apps
  page). Read its scope before the API token fallback ships.

## 10. Build order

The sign-in is the largest risk, so it is proven first.

1. **A sign-in proof.** Done by hand (§11): one complete OAuth sign-in that the
   host can drive, with a real Atlassian account.
2. **The wrapper core** (§12). The command catalog, the run, the CLI home, the
   CLI runtime, and the three tools, with unit tests against a fake binary.
3. **Sign-in and the contract.** `cli-login`, the site step, the `cli` auth
   kind, the RPC and events, the API token path, and sign-out.
4. **Gateway.** The second Solus server kind, the session, and the "needs
   sign-in" path.
5. **Desktop and web UI.**
6. **Mobile UI.**
7. **Docs and an end-to-end check** with a real Atlassian site.

## 11. The sign-in proof (1 December 2026)

One complete OAuth sign-in with `twg` 1.4.8 on macOS, driven the way the host
will drive it, with a real Atlassian account. The token was removed with
`twg logout` after the test.

| Check | Result |
| --- | --- |
| `twg login` under `script(1)`, input from a pipe | Works. It printed the link and the code. |
| The host answers `n` to "Open in browser?" | Works. The CLI waited, with a countdown from about 300 seconds. |
| Approval in the browser | The CLI completed in the same process. The link carries the code, so the person types nothing. |
| Terms consent prompt | None appeared. |
| Site | One site: selected with no prompt. The CLI printed the account name, the email, the site, and the cloud ID. |
| Encrypted store with a key from Solus | Works: "Secrets encrypted using TWG_AUTH_STORAGE_KEY". |
| The same files with no key | Refused: `AUTH_VAULT_BACKEND_MISMATCH`. |
| The same files with a different key | Refused: `AUTH_ENVELOPE_INVALID`. |
| `twg whoami -o json`, no terminal | Works. It gives the account for the connection label. |
| `twg auth refresh --force`, no terminal | Works: `status: refreshed`, `rotated: true`. |
| An enriched command with `basic-v1` | `collaborators` is an unknown command. |
| `twg logout`, no terminal | Works. `whoami` then answers `AUTH_REQUIRED`. |
| Delegated mode | A new, empty CLI home with only `TWG_OAUTH_ACCESS_TOKEN` and `TWG_SITE` answered `whoami` and `notifications`. |

What this changes in the build:

- **Do not set `TWG_AGENT_DEFAULTS`.** It stops the login, and for a tool call
  it wraps the answer in a YAML summary and writes a copy in the temporary
  directory. A tool call passes `-o json --output-summary none`, which gives
  JSON only.
- **A usage error is plain text.** An unknown command or option prints
  `error: …` with no JSON. `cli-run.ts` reads both forms.
- **The command catalog is read with the same restriction as the calls.** A
  command that `basic-v1` removes does not exist for the CLI.
- **The refresh token rotates.** One CLI home belongs to one host. A copy on a
  second host would stop working after the first renewal.
- **`twg env --export` prints the access token.** This confirms the refusal of
  `env` in §5.
- **Delegated mode needs no CLI home.** If Atlassian gives Solus a client
  (§8, decision 3), a tool call needs only the token from the vault.

## 12. The wrapper core

Step 2 of the build order, in detail. It has no RPC, no UI, and no login. Its
proof is the unit tests and one manual call with a credential in a CLI home.
Each part takes its dependencies as arguments (the fetch, the clock, the
directory, the binary path), so a test gives a fake.

Work order: the command catalog, the run, the CLI home, the CLI runtime, then
the tools.

### 12.1 `command-catalog.ts`

The source is `twg help --all -o jsonl --output-summary none`, run with the
same `TWG_COMMAND_SURFACE_RESTRICTION` as the calls. It takes 0.4 seconds and
needs no sign-in. The catalog is kept in memory for each version and
restriction; it is not written to disk.

Each `idx` line gives a path, an access (`read`, `mutation`, or `unknown`), a
kind, a tier (`basic` or `enriched`), the option names, and `leaf`. The catalog
keeps the lines with `leaf: true`. In `twg` 1.4.8 those are 734 commands: 384
read and 350 mutation. Each namespace has `leaf` absent; a namespace is not
runnable. `basic-v1` removes the enriched commands and leaves 683.

```ts
interface CatalogCommand {
  path: string[]            // ['jira', 'workitem', 'get']
  access: 'read' | 'mutation'
  kind: string              // 'resource-get', 'resource-delete', …
  options: string[]         // the option names the CLI lists for it
  description: string
}

type Admission = { ok: true; command: CatalogCommand } | { ok: false; refusal: string }

/** The one rule that says if a tool may run a command with these arguments. */
function admit(catalog: CommandCatalog, tool: 'read' | 'write', path: string[], args: string[]): Admission
```

`admit` refuses, in this order:

1. **A path that is not a runnable command.** The refusal names the nearest
   commands, so the agent can correct the call, and points to `atlassian_help`.
2. **A blocked namespace**, whatever its access: `login`, `logout`, `setup`,
   `consent`, `auth`, `env`, `upgrade`, `uninstall`, `upkeep`, `skills`,
   `cache`, `completion`, `admin`, `doctor`, `integrations`, `capabilities`,
   `submit-feedback`, `help`, and `help-map`. (`auth profile list` is a read
   command, so access alone does not protect these.)
3. **The wrong tool.** The read tool runs `read` only. The write tool runs
   `mutation` only.
4. **An option the command does not list.** Each argument that starts with `-`
   must be in the command's `options` or in the short list of global options
   that Solus permits (`--select`, `--agent-fields`, `--output-shape`,
   `--api-version`, `--show-cost`). This one rule keeps out `--user`,
   `--profile`, `-o`, `--output-file`, and `--mode`. `--site` is taken out of
   the arguments before this rule and becomes the `site` input (§12.5).
5. **An option that names a local file**: each option that ends in `-file`,
   and `--file`, `--file-map`, `--output-path`, `--out`, `--dest`,
   `--sqlite-file`, `--from-clipboard`, and `--open`. The list is in the code
   and was read from the 1.4.8 index by hand.

A limit that follows from rule 5: a write that needs a long body through
`--body-file` or `--input-file` is not possible in the first version. The
later fix is that the tool takes the text and Solus writes it to a file in the
CLI home; the agent still names no path on the host.

### 12.2 `cli-run.ts`

One call of the CLI. No shell.

```ts
interface CliCall {
  binary: string
  args: string[]            // the command path, its arguments, '-o', 'json', '--output-summary', 'none'
  env: CliEnvironment       // from cli-home.ts, complete: the process gets nothing else
  cwd: string               // the CLI home
  signal: AbortSignal
  timeoutMs: number         // 60 000 by default
}

type CliAnswer =
  | { kind: 'data'; json: VendorAnswer }
  | { kind: 'cli-error'; code: string; message: string; statusCode?: number }
  | { kind: 'usage-error'; text: string }
  | { kind: 'failed'; reason: 'timeout' | 'stopped' | 'output-limit' | 'not-started' | 'not-json' }
```

- `data`: the output is JSON and is not an error envelope.
- `cli-error`: the CLI's own envelope, `{ ok: false, error: { code, message } }`.
  A zod schema reads it. The exit code is not used to decide.
- `usage-error`: plain text that starts with `error:`, which the CLI prints for
  an unknown command or option. The line that names the binary's path on the
  host is removed before an agent sees it.
- The output limit is 5 MB, as for the other Solus servers. On the time limit
  or the stop signal, the run stops its own child: the handle that `spawn`
  returned, never a search by name.
- **One call at a time for each CLI home.** The refresh token rotates, and two
  calls that renew at the same time is not a tested case. A call takes about
  one second, so a queue is acceptable. Parallel calls are a later step.
- The log entry is `atlassian_cli_call` with the command path, the access, the
  answer kind, the duration, and the byte count. It never has the arguments or
  the output.

### 12.3 `cli-home.ts`

```ts
type CliCredential =
  | { kind: 'oauth'; storageKey: string }                 // the root key, from the vault
  | { kind: 'apiToken'; email: string; token: string }    // from the vault

interface CliHome { root: string; config: string; cache: string; tmp: string }

function cliHomeFor(personKey: string): CliHome
function cliEnvironment(home: CliHome, credential: CliCredential, options: { site: string | null; rovoCommands: boolean }): CliEnvironment
```

- The home is `<data dir>/atlassian-cli/homes/<hash of the person key>/`, made
  with mode `0700`.
- `CliEnvironment` is an exact type with one field for each variable of §4.
  `cliEnvironment` is the only place that makes it.
- From the host's environment it copies only `HTTPS_PROXY`, `HTTP_PROXY`,
  `NO_PROXY` (and their lower-case names), `SSL_CERT_FILE`, and
  `NODE_EXTRA_CA_CERTS`.

### 12.4 `cli-runtime.ts`

```ts
type AtlassianCliRuntimeStatus =
  | { state: 'missing' }
  | { state: 'installing'; receivedBytes: number; totalBytes: number | null }
  | { state: 'ready'; version: string; binary: string }
  | { state: 'unsupported'; platform: string }
  | { state: 'failed'; message: string }
```

- The binary is at `<data dir>/atlassian-cli/bin/<version>/twg`.
- Install: read `SHA256SUMS-v<version>` and the asset for the platform from
  `teamwork-graph.atlassian.com/cli/`, write to a temporary file in the same
  directory, hash while it downloads, compare, set the mode, then rename. A
  wrong hash removes the file and gives `failed`.
- Two requests at the same time share one download.
- After a new version is ready, the older version directories are removed.
- The status type goes in `packages/contracts`, because step 3 sends it to the
  clients.

### 12.5 `atlassian-cli-server.ts`

The three tools are written against one interface, so the tests give a fake
and step 4 gives the real one:

```ts
interface AtlassianCliCalls {
  catalog(): Promise<CommandCatalog>
  run(path: string[], args: string[], site: string | null, signal: AbortSignal): Promise<CliAnswer>
  /** The sites of the connection, for the `site` input. */
  sites(): Promise<string[]>
}
```

| Tool | Input | Hints |
| --- | --- | --- |
| `atlassian_help` | `{ search?: string, describe?: string[], namespace?: string }` | read-only |
| `atlassian_read` | `{ command: string[], args?: string[], site?: string }` | read-only |
| `atlassian_write` | `{ command: string[], args?: string[], site?: string }` | not read-only, destructive |

- `atlassian_help` runs `twg help <terms> --brief` or
  `twg help describe <targets>`. It does not run a `skill:` target.
- The write tool has the destructive hint because it also runs the delete
  commands, and a hint is for a tool, not for a call. So each write asks first.
- The server's MCP instructions tell the agent the method: find a command with
  help, give the command as a list of words, add no output option.
- A `data` answer goes back as JSON text, cut at the limit of the other Solus
  servers with a note to ask for fewer fields with `--select`.
- A `cli-error` whose code is `AUTH_REQUIRED`, `AUTH_INVALID`,
  `REAUTH_REQUIRED`, `AUTH_ENVELOPE_INVALID`, or `AUTH_VAULT_BACKEND_MISMATCH`
  reports the connection as refused, which gives the connect card. Each other
  error goes back to the agent as the tool's error text.

#### How the agent learns the arguments

The agent has no schema for the 734 commands. It learns a command from the
CLI's own help, which Atlassian wrote for agents:

1. **Search.** `atlassian_help { search: "jira sprint issues" }` runs
   `twg help <terms> --brief` and gives the best commands with one line each.
2. **Describe.** `atlassian_help { describe: ["jira workitem search"] }` gives
   that command's positional arguments, each option with its meaning, what is
   required, rules, an example, and the fields of the answer. One description
   is about 1.4 KB.
3. **Run.** `atlassian_read { command: ["jira", "workitem", "search"],
   args: ["login failures", "--limit", "20"] }`.

Four things make this need fewer calls and fewer mistakes:

- **A refusal teaches.** When `admit` refuses an option or a path, the error
  text has the command's description from step 2, so the agent corrects the
  call with no extra help call. A usage error from the CLI goes back as it is.
- **The server instructions have the common commands.** A short list, with an
  example each, of the commands that most sessions use: get, search, and query
  a Jira work item, and get and search Confluence content. These need no help
  call.
- **Help text is made to fit the tools.** The CLI's help tells an agent to set
  `TWG_AGENT_DEFAULTS` and its examples use `--site`. The server removes the
  `agent_guidance` field, and it accepts `--site <site>` in `args` as the
  `site` input, checked against the person's sites. So an example from the
  help works as written.
- **The description names the answer's fields**, so the agent can ask for
  fewer with `--select`.

### 12.6 Tests

In `tests/unit/integrations/`. The catalog tests use a small fixture cut from
the real 1.4.8 index. The run tests use a fake binary: a script in a temporary
directory that prints what the test tells it to.

| Rule | Test |
| --- | --- |
| A read tool never changes data | `admit` refuses a `mutation` command for the read tool |
| Sign-in commands are not reachable | `admit` refuses each blocked namespace, also `auth profile list`, which is `read` |
| An agent cannot pick the account or the output | `--profile`, `--user`, and `-o` are refused as unlisted options |
| An agent reaches only the person's sites | `--site` with a site that is not in the list is refused; one in the list becomes the `site` of the call |
| A wrong call corrects itself | the refusal of an unlisted option has the command's description |
| An agent cannot reach a file on the host | each file option is refused |
| Rovo commands are off until the person turns them on | an enriched command is absent from a `basic-v1` catalog |
| The process gets only the planned environment | the fake binary prints its environment; a host variable such as `GITHUB_TOKEN` is absent and a proxy variable is present |
| An agent never sees a path on the host | the usage error has no binary path |
| A call cannot hang a turn | a fake binary that never ends gives `timeout`, and its process is gone |
| A changed binary is not run | a wrong checksum leaves no binary and gives `failed` |
| An expired sign-in gives the connect card | `AUTH_REQUIRED` reports the connection as refused |
| A large answer does not fill the context | an answer over the limit is cut, with the note |

### 12.7 Not in this step

The login driver, the site step, the `cli` auth kind, the RPC and events, the
second Solus server kind in the gateway, and all UI. The contract change in
this step is the runtime status type only.

## 13. Setup state and progress

The connect dialog for the Atlassian CLI has four steps on its `StepRail`:
**Install**, **Sign in**, **Choose site**, and **Choose tools**. The last one
is the step that each MCP server has. This section is the state of the first
three.

### 13.1 The setup record

The host owns one setup record for each person. It is not client state: a
download continues when the dialog closes, as the browser runtime's does
(`contracts/browser-runtime.ts`), and each client that opens the dialog shows
the same step.

```ts
interface AtlassianCliSetup {
  install: InstallStep
  signIn: SignInStep
  site: SiteStep
  /** Grows with each change, so a client drops an older copy. */
  revision: number
}

type InstallStep =
  | { state: 'waiting' }
  | { state: 'downloading'; receivedBytes: number; totalBytes: number | null }
  | { state: 'checking' }
  | { state: 'done'; version: string }
  | { state: 'failed'; reason: 'network' | 'checksum' | 'disk' | 'unsupported'; message: string }

type SignInStep =
  | { state: 'waiting' }
  | { state: 'starting' }
  | { state: 'code'; userCode: string; verificationUrl: string; expiresAt: string }
  | { state: 'finishing' }
  | { state: 'done'; method: 'oauth' | 'apiToken'; account: string }
  | { state: 'failed'; reason: 'expired' | 'refused' | 'cancelled' | 'cli'; message: string }

type SiteStep =
  | { state: 'waiting' }
  | { state: 'loading' }
  | { state: 'choosing'; sites: AtlassianSite[] }
  | { state: 'done'; site: AtlassianSite }
  | { state: 'failed'; message: string }

interface AtlassianSite { name: string; url: string; cloudId: string }
```

The install is one for the host, so `install` is the same for each person
there. `signIn` and `site` are the person's.

### 13.2 What moves a step

| From | To | Cause |
| --- | --- | --- |
| install `waiting` | `downloading` | The person chooses the Atlassian CLI. If the binary is present, the step is `done` at once. |
| `downloading` | `checking` | The last byte arrived. |
| `checking` | `done` | The SHA-256 is correct and the binary is in place. |
| install `done` | signIn `starting` | At once when the person is in the dialog. After a download that ran while the dialog was closed, the step waits for the person. |
| `starting` | `code` | The CLI printed the link and the code. |
| `code` | `finishing` | The CLI printed that the sign-in succeeded. |
| `code` | `failed: expired` | `expiresAt` passed, or the CLI ended. "New code" starts again. |
| `finishing` | signIn `done`, site `loading` | The CLI ended with success. |
| `loading` | site `done` | The account has one site. |
| `loading` | `choosing` | The account has more than one site. |
| `choosing` | site `done` | The person picked a site. |

Each `failed` state names its reason in the person's words and has a retry.
Cancel is possible in `downloading` (the partial file is removed) and in
`starting` and `code` (the host stops the login that it started).

### 13.3 The browser

The host does not open the browser; the client does (§6).

- When the code arrives as the direct result of the person's click, the client
  opens the link at once.
- When the code arrives later, because a download was between the click and
  the code, the client does not take the focus. The step shows the code and
  "Open Atlassian" as the main action.

### 13.4 Progress

- The install step shows a determinate bar and "42 of 107 MB". When the
  server sends no length, it shows the received amount with no bar.
- The host sends an install update at most four times each second, and one for
  each state change. A byte count for each chunk would fill the WebSocket.
- The sign-in step shows the time left from `expiresAt`. The client counts
  down once each second, only while the step is on screen, and stops at zero.
- The done steps fold to one line each: "CLI 1.4.8 installed", "Connected as
  ada@acme.com", and the site.

### 13.4a The look of a step (2 December 2026)

The first build made the code the main thing of the sign-in and gave each
state several loose rows. The person types no code, and the rows did not
align. The rules now:

- **The code is a small fact, not a step.** The sign-in shows one line, "Code
  7KQ2-M4XD · Expires in 4:12", in secondary text. There is no code panel.
- **One block for each state**, on the left edge of the step's text: at most
  one status line or one main action, then one line of details and links.
  No row with text at one end and a value at the other.
- **One Cancel.** In the connect dialog it is the footer's. The server's row
  and the connect card have no footer, so their step shows a quiet Cancel.
- **Short text.** A step that explains itself by its title has no hint. The
  connection method options have one short line each.
- **The connected row** has four rows: Account (with the sign-in method as its
  second line), Site, CLI, and Rovo commands.

The mock-up "Atlassian CLI connect flow" shows the first build and is not
changed.

### 13.5 Messages in a step

A message of a step is a Solus callout (`ui/MarkdownAlert.svelte`), as the
connect dialog already uses for a step's error. No other box style is used. The
kinds are `note`, `info`, `warning`, and `error`. This flow uses a callout
only for a state that needs the person's action: it has no `note` and no
`info` message. The install step does not say that the download continues,
and the API token step does not explain where Solus keeps the token.

| Kind | Use | Example |
| --- | --- | --- |
| `warning` | A state that the person can recover from with one action | "The code expired." with "New code" |
| `error` | A failure of the step | "The download does not match Atlassian's checksum." with "Try again" |

An error of one field stays under that field, as in the other MCP forms.

### 13.6 The contract

- RPC: read the setup; start it with a sign-in method; cancel the current
  step; ask for a new code; choose a site; give an API token.
- One event, `integration.atlassianCliSetupChanged`, carries the whole record.
  It goes to each client of the person, not only to the one that asked, so a
  second device shows the same step. The record is small, so the host sends
  all of it; a client keeps the copy with the highest `revision`.
- After a reconnect a client reads the setup again. It does not trust the
  events that it missed.

### 13.7 A host restart

- During a download: the partial file is removed at start, and `install` is
  `waiting` again. The download does not resume.
- During a sign-in: the login process is gone, so `signIn` is
  `failed: cancelled` with "Solus restarted. Start again."
- A setup that is complete is not in the record: the connection has it.

### 13.8 Platforms

| Platform | Asset | Install | OAuth sign-in |
| --- | --- | --- | --- |
| macOS arm64, x64 | `twg-darwin-<arch>-v<version>` | tested by hand | tested with `script(1)` (§11) |
| Linux arm64, x64 | `twg-linux-<arch>-v<version>` | not tested | `script(1)` from util-linux, not tested |
| Windows x64 | `twg-windows-x64-v<version>.exe` | tested by hand (§14) | tested to the waiting state with the ConPTY script (§14) |
| Windows arm64 | `twg-windows-arm64-v<version>.exe` | not tested | not tested |

A platform with no asset gives `install: failed: unsupported`, and the dialog
offers the Rovo MCP server only.


## 14. Windows (1 December 2026)

Tested with `twg` 1.4.8 on Windows 11 x64, from Node with `shell: false` and
`windowsHide: true`. No sign-in was completed.

| Check | Result |
| --- | --- |
| Download with Node `fetch`, SHA-256 | Works. 134 MB. The hash is the one in `SHA256SUMS`. |
| Signature | Authenticode valid, signer Atlassian Pty Ltd. No `Zone.Identifier` stream, so no SmartScreen prompt. |
| Help index, `whoami`, a usage error | The same counts, error shapes, and exit codes as macOS. UTF-8, no byte order mark. |
| State | Only inside `TWG_CONFIG_DIR` and `TWG_CACHE_DIR`. |
| Arguments with spaces, quotes, and `%PATH%` | Arrive as given. |
| `child.kill()` | The process is gone. The CLI starts no child of its own. |
| `twg login` with no pseudo-terminal | **It hangs with no output.** It does not refuse, as it does on macOS. |
| `twg login` through the ConPTY script | Works: the link, the code, the prompt, `n`, and the countdown. |

What the Windows code does differently:

- **The login always runs through the ConPTY script.** The host runs
  `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File
  <script> -Exe <twg.exe> login` with three pipes. The script prints the CLI's
  process id on standard error. The end of its standard input ends the CLI.
  The script is text in the server's code and is written to the data
  directory, so it needs no file in the build.
- **The screen is drawn again and again, not printed as lines.** The host
  removes the control sequences, takes a cursor move as a line break, and
  finds `Visit:` and `Code:` with no line anchors. This parser is the one for
  macOS too.
- **The prompt's default is yes.** The host sends only the byte `n`, never
  Enter.
- **A running `twg.exe` cannot be replaced or removed.** A new version goes in
  its own version folder, as on the other platforms. The removal of an older
  folder can fail while a call runs; the next install removes it.
- **A machine whose policy forbids `-ExecutionPolicy Bypass` was not tested.**
  There the sign-in falls back to the API token.

## 15. As built: the server and the contract

### The contract

- **Auth kind.** `integrationAuthSchema` has the kind `cli`. The record of the
  server is `kind: 'solus'`, `url: 'solus:atlassian-cli'`
  (`ATLASSIAN_CLI_SERVER_ADDRESS`), `auth: { kind: 'cli' }`. A client makes it
  with `integrationCreate`; the host gives it this auth with no probe. The
  catalog does not list the address: Atlassian is one entry (decision 1), and
  the client offers the connection method.
- **One RPC.** `integrationCliSetup(request)` answers with the
  `AtlassianCliSetup` after the action. `request.action` is one of `read`,
  `install`, `sign-in` (also "New code"), `cancel`, `reload-sites`,
  `api-token`, `choose-site`, `rovo-commands`
  (`contracts/src/atlassian-cli.ts`). This replaces the list of RPC in §13.6.
- **One event.** `integration.cliSetupChanged` carries `{ setup }` to the
  person's clients. A client keeps the copy with the highest `revision` and
  reads again after a reconnect.
- **Connect.** `integrationConnectStart` answers `{ kind: 'cli', integrationId }`
  for this record, so a connect card opens the setup. `integrationDisconnect`
  is the sign-out: the CLI revokes the token, then the CLI home and the record
  go.
- **The connection row.** A complete setup (a sign-in and a site) makes the
  person's `IntegrationConnection` row, `connected`, with the account as its
  label. A sign-in that the CLI refuses later makes the row `needs-sign-in`,
  and the setup then reads `signIn: failed, refused`.
  This is in each answer and in each event, so a client needs no rule of its
  own for it.
- **The sites of a complete connection.** The site state `done` has the site
  and `sites`, the list of the account's sites, so "Change site" works after a
  restart of the app.
- **Where it signs in.** `IntegrationSignIn.signsInOnHost` is true for `cli`:
  the sign-in never goes through the person's Solus account.

### The server

| File | Owns |
| --- | --- |
| `atlassian-cli/atlassian-cli-setup.ts` | `AtlassianCliSetups`: each person's setup record, what moves each step, and the calls of the tools |
| `atlassian-cli/cli-connections.ts` | The person's record in the vault on the host (as a command's values are kept), and the connection row |
| `atlassian-cli/login-screen.ts`, `cli-login.ts` | The facts of the login screen, and the driver that acts on them |
| `atlassian-cli/pty.ts`, `windows-pty-driver.ts` | The pseudo-terminal: `script(1)` behind a shell pipe, or the ConPTY script |
| `atlassian-cli/cli-runtime.ts`, `cli-home.ts`, `cli-run.ts`, `command-catalog.ts`, `atlassian-cli-server.ts` | The wrapper core (§12) |
| `upstream-session.ts`, `gateway.ts` | The session of a `cli` server: its tools in the host process, over the person's calls |
| `connections.ts`, `agent-profile.ts` | A `cli` connection has no header, stays on its host, and is not an agent profile entry |

### Differences from the plan above

- **A host restart.** The setup record is in memory. After a restart a
  sign-in in progress is `waiting` again, not `failed: cancelled`. A complete
  connection is in the vault, so it stays.
- **The install does not start the sign-in.** The client sends `sign-in` when
  the install is `done` and the dialog is open (§13.3).
- **`--site` is accepted** in the arguments of a tool call and checked against
  the person's sites (§12.5).
- **A refusal names the command's options**, not its whole description.
- **Who can add the server.** Each person who can use the host, as for a
  server at an address. The CLI is a binary that Solus chose and checked, and
  it runs with an exact environment in the person's own folder. It is not a
  command that a person wrote, so it does not need `host.admin`.
- **`upload` commands are refused.** They take a file of the host as a plain
  argument.

### Proof

- Unit tests in `tests/unit/integrations/atlassian-cli-*.test.ts`: the command
  rule, the run and its environment, the install, the tools, the login screen
  and driver, the setup record, and the server in the gateway.
- With the real `twg` 1.4.8 on macOS: the command index (683 commands, 734
  with Rovo commands), `whoami` with no sign-in, a usage error, and the login
  driver up to the code and a cancel, with no process left.
- Not run: a complete sign-in through the driver, a call of a Jira or
  Confluence command, the Windows and Linux code paths, and the whole flow
  from a client.

## 16. Updates of the CLI

A CLI that is older than Atlassian's minimum version refuses each command
(Atlassian's release manifest has an update policy with a `minimumVersion`).
So one pinned version is not enough: the host must get a newer CLI with no
action of the person.

### Which version

| Source | What it gives |
| --- | --- |
| This build (`contracts/src/atlassian-cli-release.json`) | The version this build was tested with. A first install gets it. |
| The same file on `main` | The newest tested version. A host reads it each day and uses it when its own Solus is at or above the file's `minimumSolus`. A CLI version ships by a merge, as a model profile does. |
| Atlassian's manifest | Atlassian's current version and its minimum. When the tested version is below the minimum, the host takes Atlassian's current version, which Solus did not test. A CLI that runs is better than one that Atlassian refuses. |

`minimumSolus` exists because the sign-in reads the CLI's screen text. A
change of that text needs a change of `login-screen.ts`, and an older Solus
does not have it.

The host never goes back to an older version: a person's CLI home can hold
what only the newer CLI wrote.

### How the host updates

- **When.** The host asks which version it must have at most once each day:
  when a session opens the server, and when a person opens the setup. A call
  that the CLI refuses as too old asks at once, and the agent gets the answer
  "Solus is installing a newer version. Try again in a minute."
- **Side by side.** Each version has a folder of its own
  (`<data dir>/atlassian-cli/bin/<version>/`). The host downloads the new
  version and compares its checksum while the old one stays in use. Only then
  is the new one the version that runs. A call in flight keeps its binary.
- **No sign-in again.** The person's CLI home, sign-in, and site stay. The
  command catalog is read again for the new binary.
- **Removal.** The older folder is removed after the change. On Windows a
  version that a process still runs cannot be removed; the next daily check
  removes it.
- **A failure changes nothing.** The installed version stays in use, the
  install state has `update: failed`, and the next check tries again.
- **A host that never installed the CLI** asks for nothing and downloads
  nothing.

### What the person sees

The install state `done` has an optional `update` (`downloading`, `checking`,
or `failed`, with the version). The row of the connected server says
"1.4.8 on <host>. Updating to 1.5.0." or "The update to 1.5.0 failed. Solus
tries again later." (`atlassianCliVersionText`, the same words on desktop,
web, and mobile). There is no button: the update needs no decision.

### To release a new CLI version

1. Run the checks of §15 with the new version, and the real-code check
   (§17) on macOS and Windows.
2. Change `login-screen.ts` if the CLI's sign-in screen changed.
3. Change `version` in `atlassian-cli-release.json`, and `minimumSolus` to
   this Solus version if step 2 changed code. Merge to `main`.

### Files

| File | Owns |
| --- | --- |
| `contracts/src/atlassian-cli-release.json`, `atlassian-cli-release.ts` | The tested version, its schema, and the version comparison |
| `atlassian-cli/cli-release.ts` | Which version this host must have, from the two sources, read once each day |
| `atlassian-cli/cli-runtime.ts` | The versions on the disk, a first install, and an update beside the version in use |
| `atlassian-cli/atlassian-cli-setup.ts` | `checkForUpdate`, and the answer of a call that the CLI refused as too old |

## 17. The real-code check

One program runs the real server code against the real CLI and Atlassian's
servers, with no sign-in completed: a first install of 1.4.7, calls with the
exact environment, a hung call stopped by its time limit, a sign-in start in a
pseudo-terminal, an update to 1.4.8 while that login runs, a sign-in start on
1.4.8, and the whole setup record up to the code and a cancel. After each
cancel it checks that no process is left.

| Platform | Result |
| --- | --- |
| macOS arm64, Node 25 | Every step passed (1 December 2026). Install 7 s, code after 0.4 s, update 1 s, no process left. |
| Windows 11 x64, Node 24, Windows PowerShell 5.1 | Every step passed (1 December 2026). Install 9 s, code after 1.4 s, update 1.5 s, no process left. The exact environment was enough for PowerShell, `Add-Type`, and the CLI. After the update during a login, the folder of 1.4.7 stayed, as Windows does not remove a program that runs; the daily check now removes it. |
| Linux | Not run. |

