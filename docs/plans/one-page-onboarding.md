# One-page onboarding

Solus Cloud personal device linking was removed. The personal link flow and code polling in this plan are historical. Use direct pairing for a personal host and an organization enrollment code for a cloud machine.


Status: built (not yet released). Design: Paper file "Solus — App Manage pages", page "Onboarding · one page" (rows: Desktop · This Mac, Desktop · Cloud, Web · app.solus.sh, Intro).

## 1. Problem

A new person sees two onboardings. Solus Cloud has its own account pages (`/welcome`, `/welcome/agents`, `/welcome/data`) before the app opens. Then the app runs a stage wizard (`components/onboarding/`): a 2.6 s greeting animation, then full-screen stages. The two ask some of the same questions (agents, data), they look different, and the person cannot see how much is left.

## 2. Decisions

1. **One page, in the app.** Onboarding is one page inside the workspace: A's header ("Welcome to Solus", "Setting up <machine or organization>. Step n of m."), hairline dividers, row lanes (20 px icon slot, 120 px action slot), and a footer with `Skip esc` and one terracotta `Start ↵`. The steps are a **timeline**: a marker column (22 px) with a 1 px line between markers. A done step folds to one line with Edit or Change. One step is open. A next step is dimmed. A step that works in the background has a spinner marker. When that work fails (a cloud host that does not start), the marker shows the failure and the folded line gives the full reason; it never spins with no end. A step 1 that was skipped says "Not set up yet", not "Starting". While a cloud host comes up, folded step 1 shows its steps under the line: "Create the machine" (or "Start the machine" for a host that exists), "Install and start Solus" (or "Start Solus"), and "Connect this browser". Only what the client knows moves them: the directory's `managedState` and its own connection (`cloudHostStartSteps`). A host that fails stops at the Solus step.
2. **Solus Cloud has no account onboarding pages.** After email verification the person lands in the app at `/`. The account site keeps only sign-up, sign-in, and email verification. The organization name that sign-up makes (`namePending`) is renamed inline in the app header (dashed underline; click or Enter opens an inline field; `↵` saves, `esc` cancels).
3. **On the desktop, step 1 is where the setup lives**, because it decides where credentials and settings are kept:
   - *Your Solus Cloud account*: settings, the agent profile, and connections live in the account and sync to every machine. Agent logins stay on each machine (decision 7).
   - *This Mac only*: nothing leaves the machine. The person can sign in later.
   The account option is preselected. `Skip` keeps everything on this machine. While the browser sign-in is open, step 1 shows a spinner and steps 2–4 wait ("Opens after you sign in"); "Use This Mac only instead" leaves the wait.
4. **Desktop steps.** Both setup choices: 1 Where your setup lives, 2 Agents, 3 Projects, 4 Your phone (optional, pairs over the local network). **Onboarding never links a machine** to the account: Link and Share are in Settings → Hosts. A link adds the machine to the account's hosts and opens a private tunnel to it, so it is a choice the person makes there, never a default. (Replaces "Reach it from anywhere", which was step 4 of the account flow.)
5. **Web steps (app.solus.sh, signed in).** 1 Where your agents run, 2 Your code (GitHub, repository to clone, more connections), 3 Agents (sign in on the chosen host). A ready state ends with `Start in <repository>` and "Invite your team". The Agents step signs in on the host itself, so it comes after the host step and the code step: the code step runs while the host starts. Step 1:
   - **The account can use hosts:** a list of the hosts that answer now, in three groups from `computeChoices`: Your organization (its cloud host), Your computers, Shared with you. A host that does not answer is not shown; Settings → Hosts keeps it. The list has a search field and shows the first three hosts of each group with "Show n more". Each row has the host's operating system mark (`HostOperatingSystemIcon`) and its state as one icon (`HostStateIcon`), never a dot or a word. The default host is chosen (`defaultComputeHost`).
   - **No host yet:** the organization's cloud host only, with its size. There is no "Your own computer" choice.
   - Under either: "Want your agents on another computer? Install Solus on it →", which opens **Add a computer** (decision 11).

   Steps 2 and 3 sign in **on this page**; the person never goes to the account's Connections page or another tab:
   - **Your code** (`CodeStep`): GitHub's `Connect` opens the vault sign-in in a small window. Its last page posts the outcome to this page (`VAULT_SIGN_IN_MESSAGE_TYPE`, this origin only) and closes; the repositories load at once. The person checks one or more repositories; "Clone and start" adds each one as a project, clones each one onto the host in the order chosen, and opens the new chat in the first one. A clone that fails keeps the step open, and the retry clones only what is missing. GitHub is the only connection on this step, and it is optional: Skip starts with an empty project. A blocked window opens the sign-in in a tab, and the page reads again when it gets focus. Skip goes on to the Agents step with no repository.
   - **Agents** (`AgentsStep`, the same component as the desktop): Claude Code, Codex, and Google Antigravity, each with the relayed sign-in on the chosen host (`seatConnectStart`, `seatConnectSubmitCode`, `seatConnectCancel`, through `serverConnections.apiFor(serverId)`). The provider's CLI runs its own sign-in on the host and writes the login there. The step waits for the host: with no host it says "Choose where your agents run first."; while the host starts it says "Waiting for <host> to start…"; when the host does not start it says so and points to step 1 (`agentsHostWait`).
6. **Projects come from agent history.** The host lists the folders the person used with Claude Code and Codex (recent first). The recent ones are checked. "Open another folder" stays.
7. **Agent logins stay on the host.** The account choice keeps settings and connections, not agent logins. This applies to every host, a cloud host too (`provider-terms-compliance.md` decision 5).
   - Every Agents step (desktop, paired, and cloud) signs in the host's own Claude Code, Codex, and Antigravity with the relayed sign-in. The login stays on the host, in either setup choice.
   - A cloud host keeps its logins on its disk (`/data/state-seats`). A sleep and a restore of the same host keep them. Solus Cloud never reads them, never stores them in the vault, and never copies them to another host.
   - Each host needs its own sign-in. A person who uses a Mac and a cloud host signs in two times; a second cloud host needs another sign-in. Each side refreshes its own token, so neither side signs the other out.
   - Rejected: an account copy of a login (the login sandbox and seat sync, removed). The provider terms do not let a product collect a subscription login or move it between machines.
8. **Intro.** Kept, shorter. It plays on the desktop's first launch and on the web at a Solus Cloud origin (app.solus.sh), each time onboarding opens until it is done; a step reopened from "Get started" does not play it, and a web client paired to a standalone host does not either. It starts as the loading screen and flows from it: the boot splash, the in-app loading cover (`LoadingCover.svelte`), and the intro show one loading mark, the mark drawing on repeat, and every copy keeps the first one's cycle (`lib/loading-mark.ts`), so each handover has no jump. When onboarding is ready, each arc draws on to whole from where its cycle is (0.45 s); the mark settles beside "Solus", which slides in, with "Direct your agents from anywhere." under it (0.75 s); it holds (0.6 s); the mark rises into the page and the cover fades out (0.5 s) (`onboarding/lib/intro-sequence.ts`). Any key or click skips. Reduced motion shows the page at once, and the loading mark does not move. Transform and opacity only, so the compositor runs the drawing and the intro while the page loads and mounts on the main thread: each arc of the loading mark is its own layer that turns along its circle under a fixed clip (`lib/boot-splash.ts`), and the intro makes all its animations at the start, each with its delay.
9. **Mobile is an explicit exception.** The phone app is a client, not a machine to set up. Its first run stays "connect to a host or sign in" (the T3 sheet in `apps/mobile/`). It shows no timeline. The phone needs nothing from this work: it controls hosts that are already signed in.
10. **A step with nothing left to do opens folded as done.** A person who set things up on another device, or on this one before, does not do them again. Edit opens the step again. Each step folds only on a known fact (`isAlreadyDone`):
    - Setup (desktop): the shell is already signed in to the account.
    - Agents: on desktop, every agent is signed in on this host; in the cloud, an agent is signed in on the chosen host.
    - Projects: every recent folder in the agent history is already a project. A person with no history still gets the step, to open a first folder.
    - Machine (cloud): never. The step shows the hosts the account can use, so the person sees them and chooses (decision 5).
    - Host (web client of a host): the page's server connected with no pairing.
    - Account and Link: never. They always ask.
    - Code (cloud): GitHub is connected and the organization has a project.
    - Phone: never. Pairing is this client's own fact.
    What the account carries needs no step at all: settings, the agent profile, MCP connections, and GitHub.
11. **Add a computer** is one sub-flow inside the host step, on app.solus.sh and on a web client of a host. The person chooses:
    - *Desktop app*, for a computer they use: a short timeline. 1 Download Solus for this operating system (`https://solus.sh/api/download`, the site's builds), 2 Run the installer, 3 Open Solus (a solid button that opens `solus://link?code=…`), 4 Link this computer. On app.solus.sh the page knows when step 3 happened: the app reports the code as opened to Solus Cloud, and the page reads that state (§3.4). Step 4 ends when the computer is in the account's hosts. No spinner, no "Download again".
    - *Server*, for a machine with no screen: one command, with macOS · Linux and Windows tabs. On app.solus.sh it is `install.sh … --link <code>` (or `install.ps1 -Link`), which installs Solus and links it. With no account it is the `--setup` command, and the person then pairs with a code (`solus pair`).
    - The link code expires after ten minutes. Then the step says so, stops waiting, and offers "Get a new code". It never shows "Waiting for it to link" after the code is gone.
12. **The desktop app asks before it links.** Any website can open a `solus://` link, and a link code is a credential. `solus://link?code=…` opens the app immediately on a link page in the onboarding layout: 1 Link this computer (the account and organization the code names, what a link does, `Cancel esc`, `Link this computer ↵`), and on a fresh install also 2 Your agents, 3 Pick your projects. On an already-onboarded desktop it is one step and returns to the open workspace without opening a new tab. Cancel closes the link page without marking first-run onboarding done. Nothing links until the person confirms.
13. **The web client of a host (not app.solus.sh).** Steps: 1 Sign in to Solus Cloud, 2 Your host, 3 Agents, 4 Projects.
    - Step 1 offers *Sign in to Solus Cloud*, which navigates to app.solus.sh without completing local onboarding, where the account's hosts are (decision 5); or *Continue without an account*. To use this host from app.solus.sh, the person links it in Settings → Hosts.
    - Step 2: the page's own server connects with no step in most cases (it needs no sign-in, the browser is on the same machine or its tailnet, or the browser paired before). When the server asks for a code, the pairing is this step, not a separate dialog, and advances straight to Agents once connected. It tries the ways in the same order as everywhere (`hostOnboardingStore`): without a code first (shown in grey after it fails, as the reason), then SSH only when this browser has a paired server to run it, then a code (`pairCodeSteps`). "Add a computer" (decision 11) is also here.

## 3. Contracts

### 3.1 Agent sign-in on a cloud host

No new contract. The cloud Agents step uses the relayed sign-in that every host has (`seatConnectStart`, `seatConnectSubmitCode`, `seatConnectCancel`, and `setupHostReadiness` for the state), sent to the chosen host through `serverConnections.apiFor(serverId)`. The account vault has no `seat` ref, and Solus Cloud has no seat route. The "Get started" list reads whether an agent is signed in from each host's readiness (`hasSignedInAgentOn`). See decision 7.

### 3.2 Projects from agent history (packages/server, packages/contracts)

- RPC `agentHistoryProjects` → `AgentHistoryProject[]`, newest first, at most 200:

  ```ts
  interface AgentHistoryProject {
    path: string            // absolute, as the host sees it
    name: string            // basename
    sources: Array<'claude-code' | 'codex'>
    threadCount: number
    lastUsedAt: number      // ms since epoch
    exists: boolean         // the folder is still on disk
    isProject: boolean      // already a Solus project on this host
  }
  ```

- Claude: `~/.claude/projects/*/*.jsonl` (read the `cwd` of the first entry that has one; do not decode the folder name). Codex: `~/.codex/sessions/**/*.jsonl` (`session_meta.cwd`). Read only the head of each file. Bounded time and count.

### 3.3 Organization rename (solus-cloud)

- The app renames the organization through the account plane. If no client route exists, add one for owners (`PATCH` the organization name, clears `namePending`), with the same slug rule as `/welcome` today.

### 3.4 The state of a link code (solus-cloud, packages/contracts)

- `POST /v1/enrollment-tickets/opened` `{ ticket, machineName }`: the desktop app reports that it opened a link code. No account: the ticket is the proof. It records `openedAt` and the machine name once, and never consumes the ticket.
- `POST /v1/enrollment-tickets/state` `{ ticket }` → `{ state: 'waiting' | 'opened' | 'used' | 'expired', machineName? }`: the page that issued the code reads it while the step is on screen.

## 4. Work items

1. solus-cloud: remove `/welcome`, `/welcome/agents`, `/welcome/data` and the gate that sends people there; land in `/` after verification; keep `/sign-in`, `/sign-up`, `/verify-email`; client route to rename the organization; the sign-in page for a desktop sign-in has no device card (heading "Sign in to Solus Cloud", subtitle names the machine).
2. Solus server: agent history projects (3.2) with tests.
3. Workspace UI (desktop and web): the timeline page, desktop and web flows, inline organization rename, the Draw intro; delete the stage wizard and the greeting it replaces.
4. Docs: this plan; the mobile exception (decision 9).

## 5. Implementation notes

- The web client opens the workspace with an empty host list. A new Cloud account starts the timeline there. A browser that opens an unpaired host uses the workspace's Add host dialog with the address filled in.
- History projects: `packages/server/src/files/agent-history.ts`, served by `project-config-handlers.ts`. It needs `host.admin`, because it names folders from the owner's whole home. It reads at most 1 MiB of each file: Claude Code can write `cwd` after the first prompt.
- GitHub from the account reaches a push: while the machine owner is signed in, each read of their account's GitHub login also keeps a sealed copy in the host secret store (`github-owner-account`, `delegation-store.ts`). `solus git-credential` is a separate process with no account access, so it serves that copy first and then the host's own login. A personal delegation's revocation (sign-out) removes the copy. A member's login is never copied. A GitHub OAuth App token neither expires nor rotates, so the copy cannot sign the account out. An agent login can, which is why agent logins are not copied (decision 7).
- No link in onboarding: the desktop registers its own host with `link: false` (`HostRegistrationRequest.link`), so a sign-in never turns the tunnel on. A link code (`solus://link`, `install.sh --link`, `solus connect`) registers and links, because the person asked for that machine to be in the account.
- The desktop sends `machine_name` with its authorize request; the Solus Cloud sign-in page names the machine with it.
- Solus Cloud sends `namePending: true` on an organization in the account answer while its name is pending. The rename uses `PATCH /v1/orgs/:organizationId/settings` (`cloudAccount().renameOrganization`). That route clears `namePending` and gives the slug from the new name at the first rename, even when the person keeps the suggested name. Later renames keep the slug.

## 6. Not in scope

- Moving an existing local setup into an account, or an account setup back to local (Settings, later).
- Dark mode frames (the tokens already follow the theme).
