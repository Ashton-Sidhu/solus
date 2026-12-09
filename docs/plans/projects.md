# Projects

Status: built on desktop, web, the host, and Solus Cloud (see §11). Mobile is not built. Mocks: the page "Projects" of the Paper file "Solus — Design
system", made from its Components page (`docs/paper-design-system.md`): the
project list, the list with a project open in its panel, and the New
project dialog.

## 1. Problem

An organization cannot share its work setup. A codebase is a set of paths on
hosts. Its roots name a host id and an absolute path, so a codebase
that one person makes means nothing on the host of a different person. Nobody
can find the codebases of their team, and each new member makes the same setup
again: the same repositories, instructions, setup steps, MCP servers, and task
boards.

A person who joins a team expects to find the team's projects, choose one, and
start work. The person must not know the paths of other people.

## 2. Vocabulary

These words replace the earlier ones. Update the glossary in `CLAUDE.md` when
this plan is accepted.

- **Project** — a named set of one or more folders that one piece of work
  covers, with the setup that every session of it shares. A project names its
  Git folders by their repository (`github.com/acme/billing-api`), not by a
  path. It can belong to one person or to an organization.
- **Project repository** — a Git folder of a project, named by its repository
  key and its default branch.
- **Host folder** — a folder of a project that has no remote. It names one host
  and one path, and only its owner sees it.
- **Project on a host** — the checkouts that one host uses for a project: one
  path for each project repository, and the host folders of that host. This is
  the earlier codebase record, kept on the host (§5). The word **codebase**
  stays in code only.
- **Set up** — the command that makes a project ready on one host: it clones
  each missing repository and writes the project on that host.
- **Shared setup** — the instructions, the setup script, the MCP servers, and
  the task sources of a project.
- **Your projects** — the projects of one person: each project and each
  folder of the picker on their hosts, and each shared project that they added
  to their picker.

The earlier meaning of "project" (one folder on a host, `ProjectEntry`) is
**folder** in the UI. "Project folder" keeps its meaning: the folder that a
session works in.

## 3. Decisions

1. **A project has one or more folders.** The rule of a codebase that asks for
   two roots, or one container, goes away. One repository can be a project.
2. **A project names repositories, not paths.** The shared record holds
   repository keys. Each host finds its own checkout of each repository (§5).
   This is the one fact that makes a project shareable.
3. **The codebase logic stays.** The project on a host is the codebase record:
   roots, members found in a container, task folders, session folders, the
   Run on copy, and the codebase block of the agent instructions. A project
   adds the shared fields on top. Each codebase record gets a `projectId`.
4. **A project has no group.** Access sorts the list: a section for each
   team, then everyone in the organization, then only you. A second label
   next to the teams confused people, because a group is not a team and gives
   no access.
5. **Visibility has three values.** `private` (the owner only), `team` (one
   team of the organization, from the `team` and `team_member` tables of Solus
   Cloud), and `organization` (every member). The owner team, the person who
   made the project, and the organization owners and admins can edit. Each
   other reader can open the project, set it up, and start sessions in it.
6. **A host folder stays on its host.** A folder with no remote cannot be
   cloned by a different person. It is in the record, but only its owner sees
   it, and only on its host. The New project form says so.
7. **Run on does not change.** The Run on list, its rules, and its copy of a
   codebase stay as `run-on-codebases.md` says. A project only gives Run on
   the members to copy, as a codebase does now.
8. **The picker shows Your projects.** A project or a folder on your hosts is
   in your picker. A shared project with no folder on your hosts is in your
   picker when you add it: "In my picker" is a personal setting, synced with
   the account (`pinnedProjectIds` in the personal settings). The picker and
   the Projects page read one list, `projectListStore.items`, and one rule,
   `itemsInScope(…, 'yours', …)`. The picker builds no list of its own: its
   rows are that part of the list (`pickerRows` in
   `components/input/lib/picker-projects.ts`), each with the facts of the run
   (current, the note for the host). The settings project picker, which
   chooses a folder and not a project, still lists the host folders. The organization can have hundreds of
   projects; the picker stays short. **Remove from your picker** is the way
   out: for a folder, Solus stops listing it (the folder stays); for a shared
   project, Solus forgets its folders on your hosts (the project and the
   folders stay); for a project of only you, the project goes away (the
   folders stay), after a question. Each row of the composer picker, other
   than the current project, has a remove button on hover. It removes the
   project at once and shows a toast with Undo; the removal is done when the
   toast closes (`removeFromPickerWithUndo`). If the project gave you task
   boards, a second toast offers **Remove boards**.
9. **Skills are not shared setup.** Each repository brings its own skills.

## 4. The records

### In Solus Cloud (signed in)

The organization's projects live in Solus Cloud, under
`/v1/orgs/:organizationId/projects`.

| Table | Fields |
|---|---|
| `project` | `id`, `organization_id`, `name`, `description`, `visibility` (`private`, `team`, `organization`), `team_id` (nullable), `created_by`, `badge`, `updated_at`, `deleted_at` |
| `project_repository` | `project_id`, `repository_key`, `name`, `default_branch`, `position` |
| `project_setup` | `project_id`, `instructions` (Markdown, at most 32 KB), `setup_script` (at most 16 KB), `mcp_servers` (JSON, §6.3), `task_sources` (JSON array of `IssueSource`), `updated_at` |

A host folder is not in Solus Cloud. Its path is a fact of one host, so it stays
in the project on that host (§5).

The routes check the reader for each request: a member of the organization,
and a reader of the project by its visibility. A `PATCH` names the
`updated_at` that it read. When a different person saved first, the answer is
409 with the current record, as the organization settings do.

A host reads the projects with the delegated token of the person
(`sync/delegations.ts`). It keeps a copy for each turn start, and it reads
again when the cloud sends a change or when the copy is older than one hour.

### On the host (signed out, or the project on a host)

Signed out, a project is a codebase record with `organization_id = local`, the
same as now. The shared setup of a signed-out project is a JSON column on the
same row.

The codebase record gets these fields:

- `project_id` — the cloud project, or null for a signed-out project.
- `roots[].repositoryKey` — the repository that a root is a checkout of. Set
  up writes it. A host folder has none.

A codebase with a `project_id` takes its name, badge, and repositories from the
cloud copy. Its roots stay the facts of this host. The newest `updated_at`
still wins between hosts.

## 5. Set up

**Set up** on a host:

1. Reads the repositories of the project.
2. For each one, finds a checkout on the host: a root of a codebase with the
   same `repositoryKey`, then a folder of the host's folder list with the same
   remote (`projects-manifest.ts`). A found checkout is not cloned.
3. Clones each missing repository into the projects folder of the person, with
   one credential, as the Run on copy does (`prepareDispatchCheckout`).
4. Writes the codebase record with the `project_id` and a root for each
   checkout, and a newer `updated_at`.
5. Runs the setup script (§6.2).

The setup card shows one row for each repository, with the states of the Run
on copy: `active`, `done`, `skipped` ("on this host"), `warning`, and `error`.
A failed clone stops only its own row; the project is then "2 of 3 here".

A person can point a row at a checkout that they have already ("Use a
different folder…"). This changes only the root on that host.

The state "on this host" of a project is: **Ready** (each repository has a
root), **N of M here**, or **Not set up**. The host answers it from its codebase
records; nothing is stored for it.

When a session starts in a project that is not ready on its host, the setup
card sets it up first. Run on does the same for a different host, as now.

## 6. Shared setup

### 6.1 Instructions

The project instructions go into the agent instructions next to the codebase
block (`runtime-instructions.ts`), under `## Project instructions`, for Claude
and Codex. The `AGENTS.md` and `CLAUDE.md` files of each repository still load
as the provider loads them. The project instructions come after them, because
they cover all repositories.

### 6.2 Setup script

The setup script runs in the project folder after each Set up, and after Solus
makes a worktree or a task folder for a session of the project. It runs after
the `worktreeLayout.create` command of each repository. Its output is one step
of the setup card. A failure gives a warning, and the session starts.

### 6.3 MCP servers

The project names each server: a URL, or a command with its arguments, and the
names of the variables that it needs, never their values. The credentials stay
personal: each person signs in through the vault, as for each other MCP server
(access-model D3).

- A server of the project joins each run of the project, for Claude and Codex.
- A person who has not signed in sees the server as **Needs sign-in** on the
  session and in the project panel. Solus does not leave it out without a
  message.
- A command server runs on the person's host. The first time that a person
  starts a session in a project with a command server, Solus asks them to
  approve the command. A change of the command asks again.
- In the existing contract, the place of a project server is
  `{ projectId }`, next to `{ projectPath }` and `{ codebaseId }`
  (`project-mcp-servers.md`).

### 6.4 Task sources

The project names its task boards (`IssueSource`: a GitHub repository or
project, a Linear team, a Jira project or board). When a person adds a project
to their picker, Solus asks: **Load the task boards of this project?** A yes
adds the sources to that person's task sources, with a mark of the project. The
person reads them with their own account. A person who removes the project from
their picker is asked if the boards go too. A change of the project's boards
shows in the project panel; Solus does not change a person's sources without a
yes.

## 7. Surfaces

| Surface | Desktop and web | Mobile |
|---|---|---|
| Projects place in the sidebar places column | Yes, with a global shortcut | A tab in the home screen |
| Project list: your projects, then Team and All, with search | Yes | Yes |
| New project: name, folders, share with | Yes | Yes |
| Project panel: folders, shared setup, sharing | Yes | Yes |
| Set up on this computer (clone the missing repositories) | Yes | Yes |
| In your picker | Yes | Yes |
| Project picker shows your pinned projects | Composer project picker | New chat screen |

Settings → Codebases goes away. Its page of one codebase becomes the Folders
section of the project panel.

### The project screens

The Projects place is one full-page list, like the other list pages
(Issues, Pull requests). It is built from the same list-page parts
(`components/ui/list-page/`), not from new ones. A project opens in a panel
beside the list, as an issue does. A
project is a thing to manage and share. It does not start or list sessions; a
session uses a project through the project picker, as now.

Each project shows its badge, the same mark as a codebase badge
(`CodebaseBadge.svelte`: letters or an emoji on its colour): in the list, in
the panel title, and in the project picker. Apart from the badge, the
screens are plain text. They use no status dots and no coloured accent lines.
A state is a sentence ("2 of 3 on studio-mac",
"You are not signed in to Stripe") next to the button that changes it. A
state on a host names that host by its Solus name (`projectListStore.hostNameHere`,
the label of the host that the page reads), not "this computer", because that
host can be a different machine.
Repository names, paths, and commands use the UI font, not the monospace font.

- **Project list.** It is a `ListPage`, as the Issues page is:
  - The header is `PageCrumbLine`: the title **Projects**, the organization
    and the time of the last read (with refresh), and a close button.
  - The scopes row (the `scopes` slot, in the style of `TaskSourceStrip`):
    **Your projects** (the projects and folders on your hosts and the shared
    projects in your picker, the default), **Your
    teams** (the projects of your teams), and **All of <organization>**
    (every project that you can see), each with its count.
  - Signed out, the page names no organization: the scopes row goes (the
    list is Your projects), the **Share** chip goes, and New project does not
    ask who to share with.
  - The filter row: `ListFilterBar` (a search over name, folder, and team,
    with **Sort** from `ListSortMenu` (name, last changed) and **Filters**
    from `ListFilterMenu` (not set up on the host), and **New project** as
    the `primaryAction`.
  - The list: `VirtualList` with a `ListGroup` header for each access
    section, with its count: each team (A–Z), **Everyone at <organization>**,
    **Only you**, and last **Shared** (a shared project that Solus cannot read
    now).
  - A row has the shape of `TaskListRow` (62px, no border): the badge in
    the glyph slot; the name; a muted second line with the folder names and
    the state on the host; and on the right the
    creator's avatar (`ListAvatar`) over the time of the last edit.
  - The list is virtual, so hundreds of projects stay fast. The default
    scope stays short, and the search finds the rest.
- **Project panel.** A click on a row opens the project as the Issues page
  opens an issue:
  - When the page has room (`canSplitDetailPanel`), the list narrows to the
    left and the project opens in a panel on the right. The row stays marked.
    The narrow list keeps its header, scopes, search, **New project**, and
    62px rows, so nothing above or in the list moves when a project opens;
    only Sort goes until the panel closes. The panel has a resize
    handle, and its width is kept (`detail-panel-width.ts`, key `projects`).
  - When the page is narrow, the panel covers the list.
  - The bar of the panel is `SubPageCrumbLine`: **Projects / <name>** (the
    crumb closes the panel), the chips **In your picker** and **Share**, the
    previous and next buttons, a menu, and close. Up and Down in the list
    and the step buttons move through the projects in list order, and Escape
    closes the panel.
  - Under the title, description, and one line (team, creator, last edit)
    are three sections, and the panel scrolls:
  - **Folders**: one plain line for each folder, with no table, border, or
    divider. A line has the favicon of the folder when it has one (the
    favicon resolver of the project chip, `projectFaviconResolver`), else a
    folder icon (blue with a branch mark for a repository, grey for a folder
    with no remote). A clone line and a folder on a different host have no
    favicon. Then the name, the repository and branch, and the path on the
    host, or **Clone** for one that is not there. "N of M on <host>" and
    **Set up** are in the section
    header. **Add a folder** and **Paste a Git URL** are under the lines.
  - **Shared setup**: **Instructions**, **Setup script**, **MCP servers**
    (with the sign-in state of the reader), and **Issue boards**, one row
    each in a `RowCard`: the label, up to two lines of the current value,
    and **Edit**. **Edit** opens the row. Instructions and the setup script
    open in `EditorField` (Markdown and Shell); ⌘↩ saves and Escape cancels.
  - **Sharing**: a `RowCard` with **Who can use it** (a menu of Only you,
    each team of the person, and Everyone, for an editor of a shared
    project) and **Who can edit it**.
- **Delete.** The panel menu has **Delete project** for each project that
  the person can delete (`canDeleteProject`: any project that is not shared,
  and a shared project that they can edit). A right-click on a row opens a
  menu with **Open project** and **Delete project**. Neither asks first: the
  project goes out of the list at once, and a toast gives **Undo**. Solus
  deletes the project when the toast closes (`deleteWithUndo`). Delete
  takes the project out of the picker too, and the folders stay on disk.
- **New project.** A dialog over the list, opened from **New project**. It has:
  - the name, an optional description, and the badge: **Icon** (one or two
    letters, or one emoji; empty uses the two-letter initials of the name,
    `projectInitials`: "Payments" gives PA, "Edge gateway" gives EG) and
    **Colour** (**Automatic** takes a colour from the name, or one of the
    badge colours), with a live preview. These are the fields of
    `CodebaseBadgeEditor.svelte`. Its help text shows only for an icon that
    is not valid.
  - **Folders**: one plain line for each folder, as in the project panel,
    with a remove button on hover. The note of a line is its path, "Clones
    when you create the project", or "Only you see this folder". Under the
    lines are **Add a folder** and **Paste a Git URL**.
  - **Share with**: **Only me**, a team (the person's team by default), or
    **Everyone at <organization>**, as one line each with no explanation.
  - **Cancel** and **Create project**, with a problem on the same line.

## 8. Migration

- Each codebase on a host becomes a signed-out project or a private project of
  its creator, with the same id. Nothing moves to Solus Cloud by itself.
- **Share to Acme…** on a private project sends it to Solus Cloud. Each root
  with a remote becomes a project repository. Each root with no remote stays a
  host folder.
- A folder is a project with one folder. A folder of the host's folder list
  that no project holds shows in Your projects, in the picker and on the
  Projects page, with the other projects. The picker has no separate Folders
  list, and a folder that a project holds shows only as that project. Solus keeps no project record for the
  folder until the first change to it (a name, a description, a folder, the
  setup, or Share). That change makes the record, and the panel follows it.
- **No second cloud project.** The old organization project directory
  (`workspace_projects`: one record for each repository) is removed. Migration
  `0033_drop_workspace_projects` (SQLite) and `0005_drop_workspace_projects`
  (Postgres) drop its table. A shared project is the one project of an
  organization.
  - The Solus API names a project by its repository key. A session has
    `projectRemote` and the `repositoryKey` filter; a work has `cwd` and the
    `projectKey` filter and input. The `projectId` field and filters are gone.
  - Cloud onboarding (the Code step) makes one shared project, for everyone,
    for each repository that is chosen. Get started counts the shared
    projects.
  - The default branch of a repository comes from the shared project that
    names it.
  - Mobile loses the project name and default branch settings of a checkout.

## 9. Not built

- Skills in the shared setup.
- A copy of a host folder to a different person or host.
- Set up from a client for a host that is offline.
- Project roles other than "edits" and "uses".

## 10. Open questions

1. **Mobile New project form.** §7 gives mobile all capabilities. Confirm, or
   approve an exception: mobile opens, sets up, and pins, but does not make or
   edit projects.
2. **Rename of `ProjectEntry` in code.** The UI says "folder" at once. A rename
   of the code is a large change. Do it in the same work, or later?

## 11. What is built

- **Contract.** `packages/contracts/src/shared-projects.ts`. A codebase record
  has `project` (`projectId`, `repositories`, `description`, `setup`)
  and each root can have a `repositoryKey`. A codebase is live with one folder,
  or with no folder and one or more repositories (`hasEnoughFolders`).
- **Host.** `projectSetUp` (`execution/projects/project-set-up.ts`) finds or
  clones each repository and writes the codebase record. The setup script
  (`execution/projects/project-setup-script.ts`) runs after Set up and as the
  setup card step "Run the project setup script" after a worktree or a task
  folder. It also runs with that label after a move to a new worktree or task
  folder (`execution/sessions/worktree-move.ts`; `solus_checkout_move` and Continue
  in worktree), never after a move back to the project folder. A failure is a
  note to the agent, and the move completes. The project instructions come after the codebase block for Claude,
  Codex, and ACP.
- **MCP servers.** At each run start, and when a person reads their servers
  (`integrationList`), the host keeps one integration record of each project
  server for that person, in the place `{ codebaseId }`
  (`integrations/project-servers.ts`). These records are the only state of a
  project server: the project panel and the project page read them from the
  one client store (`mcpStore.integrations`), and a record has
  `projectServer: true`. A change of the servers of a project sends
  `integration.changed` with `change: 'list'`, so each client reads the list
  again. A shared project is a
  codebase record on each host, so no `{ projectId }` place is necessary. A
  command server needs the approval of the person once for each command hash.
- **Solus Cloud.** `GET|POST /v1/orgs/:organizationId/projects` and
  `GET|PATCH|DELETE /v1/orgs/:organizationId/projects/:projectId`. A `PATCH`
  sends `{ expectedRevision, draft }`; a conflict answers 409 with the current
  project. The host reads with the delegated token of the person
  (`sync/shared-projects/shared-projects.ts`) on demand and each hour.
- **Organization.** Each shared-project call names the organization. The
  clients send the organization of the switcher
  (`organizationSelection.activeOrganizationId`) and read again when it
  changes; an answer for a different organization is dropped. With no
  organization, the list shows only the local projects, and Team and All say
  "Choose an organization in the switcher to see its projects." A member of an
  organization reads only that organization; the host owner reads each
  organization that the host acts in for them. The hourly read covers each
  organization of the owner, so the copy for turn start holds all of them.
- **Distinct folders.** On one host, a folder is in one live codebase only.
  Two roots overlap when they are the same folder or one is inside the other
  (`rootHeldElsewhere` in `client-core/src/codebases.ts`). The host refuses a
  save that adds such a root (`saveCodebase`; a root that the stored copy has
  already is not checked), and the client store, the folder picker, Set up,
  `solus_project_update`, and codebase formation refuse it first with the text
  `"<path>" is in the project <name>. Remove it there first.` Set up does not
  use a checkout of a different project. When the project folder of a session
  is in a codebase, an attached repository goes into that codebase; formation
  makes no codebase when the attached folder is in a different one.
- **Desktop and web.** The Projects place (`opt+shift+=`): a full-page
  `ListPage` with the scopes, search, Sort, the filter "Not set up on this
  computer", and sections by access (`components/projects/`,
  `lib/project-rows.ts`); the project panel beside the list; the New project
  dialog; and Your projects in the composer project picker. Settings →
  Codebases and the project switcher are removed.
- **Agent tools.** The project tools use the model of the Projects page
  (`execution/agents/tools/project-catalog.ts`): the codebases of the
  person, the shared projects of the organization of the session, and each
  folder of the host that no codebase holds. `solus_project_list` has the scopes
  `yours`, `team`, and `all`. `solus_project_read` gives the folders, the
  `.solus/config.json` settings of each folder on the host, the shared setup,
  and sharing. `solus_project_create` takes folders, repositories, or a new Git
  folder, and `share`. `solus_project_update` changes the name, description,
  folders, repositories, shared setup, sharing, and `folder_settings`. A
  reader of a shared project can change only its folders on the host.
  `solus_project_delete` deletes the project. Agents do not run Set up on an
  existing project; `solus_project_create` clones its missing repositories. A chat
  that makes or finds a project can continue there: `solus_checkout_move` with the
  folder of the project and no branch holds the move until the turn ends, then
  moves the chat with the same workspace move as the person's folder picker
  (`moveChatAtTurnEnd` in `execution/sessions/session-workspace.ts`). With
  `continue_with`, the next turn starts there at once. The agent
  decides from the conversation; a session in a project does not move. The
  codebase tools and `clone_project` are removed. In the MCP server tools, the
  scope `project` is a project, and `folder` is one folder. A session in no
  organization sees no shared projects. "In your picker" is changed with
  `solus_config_update` (`pinnedProjectIds`).

Not built yet:

1. Mobile.
2. Solus Cloud does not send a change to the hosts; a host reads each hour.
3. Two codebases that held the same folder before the rule below keep it. A
   session in that folder gets no codebase, and the host logs
   `codebase_overlap` one time. Solus does not change that data.
