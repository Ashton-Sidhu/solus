# Projects

Status: built on desktop, web, the host, and Solus Cloud (see §11). Mobile is not built. Mocks: the page "Projects" of the Paper file "Solus — Design
system", made from its Components page (`docs/paper-design-system.md`): the
project list, the list with a project open in its panel, and the New
project dialog.

## 1. Problem

An organization could not share its work setup. A project was a set of paths on
hosts. Its roots named a host id and an absolute path, so a project
that one person made meant nothing on the host of a different person. Nobody
can find the projects of their team, and each new member makes the same setup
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
  path for each project repository, and the host folders of that host (§5).
  The code calls the record `Project`. Until 2026-12-09 it was `Codebase`.
- **Set up** — the command that makes a project ready on one host: it clones
  each missing repository and writes the project on that host.
- **Shared setup** — the instructions, the setup script, the MCP servers, and
  the task sources of a project.
- **Your projects** — the projects of one person: each project and each
  folder of the picker on their hosts, and each shared project that they added
  to their picker.

The earlier meaning of "project" (one folder on a host) is **folder** in the
UI, and `FolderEntry` in code. "Project folder" keeps its meaning: the folder that a
session works in.

## 3. Decisions

1. **A project has one or more folders.** The earlier rule that asked for
   two roots, or one container, goes away. One repository can be a project.
2. **A project names repositories, not paths.** The shared record holds
   repository keys. Each host finds its own checkout of each repository (§5).
   This is the one fact that makes a project shareable.
3. **The host record stays.** The project on a host is one record:
   roots, members found in a container, task folders, session folders, the
   Run on copy, and the project block of the agent instructions. The
   shared fields go on top (`details`). A copy of a shared project has its id in
   `details.sharedProjectId`.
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
   it, and only on its host. The New project dialog says so when the project
   is shared.
7. **Run on does not change.** The Run on list, its rules, and its copy of a
   project stay as `run-on-projects.md` says. A project only gives Run on
   the members to copy, as a project does now.
8. **The picker shows Your projects.** A project or a folder on your hosts is
   in your picker. A shared project with no folder on your hosts is in your
   picker when you add it: "In my picker" is a personal setting, synced with
   the account (`pinnedProjectIds` in the personal settings). The picker and
   the Projects page read one list, `projectsStore.items`, and one rule,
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
10. **One rule says which folders are the same folder.** It is the rule of the
    project picker: the Git remote (`repositoryKey`), else the host and path
    (`projectKeyOf` and `groupByProject` in
    `packages/client-core/src/project-identity.ts`). `projectFolders` in
    `project-folders.ts` applies it to a project. The Projects page, the
    project icon, and the agent tools read its answer and have no rule of
    their own. The record of an older host can have a path with no key; then
    the reader takes the key from the folder list of the host, which the picker
    also uses.
11. **A project points to folders.** Remove takes the folder out of the
    project: its repository, and its checkout on each host
    (`withoutFolder`). The files stay on disk.
12. **The record names each repository one time. A checkout is not a folder of
    the project.** The record keeps a path only for a folder that Git cannot
    name: a folder with no remote, and a container. Where a repository is on a
    host is a fact of that host (§4). A new computer thus adds nothing to the
    project.
13. **A host finds its own checkouts.** At start, and when a project or the
    folder list changes, the host looks for each repository that has no
    checkout there (`ProjectCheckouts` in
    `execution/projects/project-checkouts.ts`). It takes the first folder of
    its folder list with the same remote that no other project holds. Set up
    uses the same finder. A cloud machine, and the record of an organization on
    a personal machine, do not do this: their folder list can have the private
    folders of a different person. There, Set up finds the folder.
14. **The folders of a removed host do not show.** When the host list and the
    account are both read and a host is in neither, the clients leave its
    folders and checkouts out (`withoutGoneHosts`). Agents hear only of hosts
    that are in the host list. The record keeps a path with no remote, because
    a different device can still know that host. The folders come back when the
    host does.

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

Signed out, a project has `organization_id = local`, the
same as now. The shared setup of a signed-out project is a JSON column on the
same row.

The project record gets these fields:

- `sharedProjectId` — the cloud project. A signed-out project has none. The
  stored JSON calls it `projectId`.
- `repositories` — the repositories of the project, each one time. For a
  project of Solus Cloud, they are the repositories that a person set up.

The table of the records keeps its first name, `codebases`. Its `roots` column keeps only the folders with no remote and the
containers. The table `codebase_checkouts` (`codebase_id`, `host_id`, `path`,
`name`, `repository_key`) keeps where each repository is on this host. A host
keeps no path of a repository on a different host: at each start it deletes
such rows (`keepOwnCheckouts`). It still keeps the path of a folder with no
remote on each host, because no other fact names that folder.

A client joins the records of its hosts (`mergeProjects` in
`packages/client-core/src/projects.ts`). The name, the repositories, and the
folders with no remote come from the newest record. Where a repository is on a
host comes only from that host. Thus a client shows no path for a host that
was offline since the client started.

An agent names a host and a repository, not a path. The project block of the
prompt lists the repositories that are not on this host. `cwd` of
`solus_session_start` takes a repository (`github.com/owner/name`) for a
different host, and Solus reads its folder from the folder list of that host.

Over RPC, `Project.roots` has both: each checkout with its `repositoryKey`,
and each path with none. Thus an older host or client still reads the record.
A save with a checkout names its repository in the project
(`withNamedRepositories`). The host replaces its own checkouts when the save
has one of them, and ignores the checkouts of other hosts. A checkout that a
host finds by itself (§3, decision 13) does not change `updatedAt`, because it
changes nothing for the other hosts.

A project with a `sharedProjectId` takes its name, badge, and repositories from the
cloud copy. The newest `updated_at` still wins between hosts.

## 5. Set up

**Set up** on a host:

1. Reads the repositories of the project.
2. For each one, finds a checkout on the host: the saved checkout of the
   project, then a folder of the host's folder list with the same
   remote (`projects-manifest.ts`). A found checkout is not cloned.
3. Clones each missing repository into the projects folder of the person, with
   one credential, as the Run on copy does (`prepareDispatchCheckout`).
4. Writes the project record with the `sharedProjectId`, the checkouts of this
   host, and a newer `updated_at`.
5. Runs the setup script (§6.2).

The setup card shows one row for each repository, with the states of the Run
on copy: `active`, `done`, `skipped` ("on this host"), `warning`, and `error`.
A failed clone stops only its own row; the project is then "2 of 3 here".

A person can point a row at a checkout that they have already ("Use a
different folder…"). This changes only the checkout on that host.

The state "on this host" of a project is: **Ready** (each repository has a
checkout), **N of M here**, or **Not set up**. The host answers it from its project
records; nothing is stored for it.

When a session starts in a project that is not ready on its host, the setup
card sets it up first. Run on does the same for a different host, as now.

## 6. Shared setup

### 6.1 Instructions

The project instructions go into the agent instructions next to the project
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
  `{ projectId }`, next to `{ projectPath }` and `{ projectId }`
  (`project-mcp-servers.md`).

### 6.4 Task sources

The project names its task boards (`IssueSource`: a GitHub repository or
project, a Linear team, a Jira project or board). When a person adds a project
to their picker, Solus asks: **Load the issue sources of this project?** A yes
adds the sources to that person's task sources, with a mark of the project. The
person reads them with their own account. A person who removes the project from
their picker is asked if the boards go too. A person who adds a source on the
project page also gets it in their own sources, with no question: the choice is
the yes. Its issues show on the Issues page, not on the project page. A change
that another person makes to the project's boards shows on the project page;
Solus does not change a person's sources without a yes.

A session that starts from an issue starts in the issue's own GitHub repository
when a connected host has it. Otherwise (Jira, Linear, or a GitHub repository
that no connected host has) it starts in a project that names the issue's
source (`sourceProjectStart`): the project of the input bar first, then a
project that holds the input bar's folder, then the one used most recently. The
folder is the one that the project picker opens. A project with no folder on a
connected host is not a choice. With no such project, the session starts in the
folder of the input bar.

## 7. Surfaces

| Surface | Desktop and web | Mobile |
|---|---|---|
| Projects place in the sidebar places column | Yes, with a global shortcut | A tab in the home screen |
| Project list: your projects, then Team and All, with search | Yes | Yes |
| New project: name, folders, share with | Yes | Yes |
| Project page: instructions, setup script, sharing, folders, MCP servers, issue sources | Yes | Yes |
| Set up on this computer (clone the missing repositories) | Yes | Yes |
| In your picker | Yes | Yes |
| Project picker shows your pinned projects | Composer project picker | New chat screen |

Settings → Codebases went away. Its page of one codebase became the Folders
section of the project page.

### The project screens

The Projects place is one full-page list, like the other list pages
(Issues, Pull requests). It is built from the same list-page parts
(`components/ui/list-page/`), not from new ones. A project opens in a panel
beside the list, as an issue does. A
project is a thing to manage and share. It does not start or list sessions; a
session uses a project through the project picker, as now.

Each project shows its icon (`ProjectBadge.svelte`, drawn by
`ProjectTile.svelte`): in the list, in the page title, in the project picker,
and on its sessions. The rules are in `packages/client-core/src/project-icon.ts`
and are the same on desktop, web, and mobile:

- **One folder** shows its favicon. A favicon with a clear background is
  directly on the background of the screen, with no tile. A mark that would
  not show there (a black mark in dark mode, a white mark in light mode) gets a
  tile of the opposite tone on desktop and web. A full-square favicon has the
  round corners of a tile. With no favicon, a tile shows letters on a solid
  colour. After the favicon files in the folder root, Solus checks
  `public/favicon.ico`, `static/favicon.ico`, `apps/web/public/favicon.ico`,
  `static/favicon.svg`, `static/favicon.png`, and `src/lib/assets/favicon.svg`
  in that order.
- **More than one folder, or a container,** is a tile in two parts, so that a
  project never looks the same as one of its folders. The left part has the
  letters on the colour of the project. The right part has two of its folders:
  first the folders with a favicon, then a folder on its own colour. The same
  image shows only one time. The colours are the same at each size, so that the
  small icon and the large icon look like one icon. Below 28px the two cells are
  plain, because a folder is too small to read there: the main colour of the
  favicon, or the colour of the folder. From 28px, the favicon is on a light tint
  of its main colour, and the other folder shows its letter.
  The folders are the folders of the project page: one for each repository
  (decision 10).
- The letters and the colour come from the name, or from the badge that a
  person set. On a project with one folder, a badge replaces
  the favicon.
- Below 28px the tile shows one letter, then two
  (`PROJECT_ICON_LETTERS_MIN_SIZE`). The colours are `PROJECT_TILE_COLORS`.

Apart from the icon, the
screens are plain text. They use no status dots and no coloured accent lines.
A state is a sentence ("2 of 3 on studio-mac",
"You are not signed in to Stripe") next to the button that changes it. A
state on a host names that host by its Solus name (`projectsStore.hostNameHere`,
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
    list is Your projects), **Shared with** goes, and New project does not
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
- **Project page.** A click on a row, or Enter on the marked row, opens the
  project.
  - When the page has room (`canSplitDetailPanel`), the list narrows to the
    left and the project comes in from the right, in a panel beside it. The row
    stays marked. Sort goes until the panel closes. The panel has a resize
    handle, and its width is kept (`detail-panel-width.ts`, key `projects`).
  - When the page is narrow, the project covers the list.
  - With no open project, Up and Down in the list move the mark only. With an
    open project, they step through the projects, and Escape closes it.
  - The bar is `SubPageCrumbLine`: **Projects / <name>** (the crumb closes the
    project), the chip **In your picker**, the previous and next buttons, a
    menu, and close. The step buttons move through the projects in list order,
    and Escape closes the project.
  - The page has two columns. The left column is the document: the icon, name,
    description, one line (team, creator, last edit), **Instructions**, and
    **Setup script**. The right column is the properties: **Shared with**,
    **Folders**, **MCP servers**, and **Issue sources**. When the pane is
    narrow, the properties go below the document.
  - An empty **Instructions**, **Setup script**, **MCP servers**, or **Issue
    sources** has no section. Each one is a row of the list **Make this project
    easier for agents** (`ProjectNextSteps`), below the filled sections and
    across the full width of the page. The row
    says why the thing is useful. A click opens the editor with the focus in it,
    or the picker of the section. When the thing has a value, its row goes and
    its section comes. Escape in an editor with no text puts the row back. The
    list goes when nothing is empty. A person who cannot edit the project does
    not see the list; when the project has no setup at all, one line says so and
    who can edit it.
  - The first change to a folder that is not a project yet makes the project.
    The page stays open and keeps the focus.
  - There is no Edit, Save, or Cancel button. Each change saves at once.
    `ProjectSetupSaves` sends the changes of the shared setup one after the
    other, and each one starts from the latest setup.
  - **Instructions** and **Setup script** are open in `EditorField`
    (Markdown and Shell). The text saves when the person leaves the field, and
    with ⌘↩. Escape puts the saved text back. When the save does not work (a
    different person saved first, or the host does not answer), the field shows
    **Not saved**, the text stays, and ⌘↩ saves it again. A person who cannot
    edit the project sees a lock and who can edit it.
  - Each property is a `ProjectSection` with a **+**, and each line is a
    `ProjectRow`. A click on a line opens its menu.
  - **Shared with** is a menu of Only you, each team of the person, and
    Everyone. A choice saves at once for a shared project. For a project of
    only the person, the choice opens `ShareProjectDialog` first. The section
    goes when the person is signed out.
  - **Folders**: the line has the favicon of the folder when it has one (the
    favicon resolver of the project chip, `projectFaviconResolver`), else the
    letter of its name on its colour (grey for a folder with no remote). Then
    the name, and the path, **Not on <host>**, or **On <other host>**. A
    repository that is on two hosts is one line (decision 10). The menu
    has **Open in <editor>**, **Copy path**, and **Remove from project**. When a
    repository is not on the host, "N of M on <host>" and **Set up** are under
    the lines. The **+** opens the **Open project** dialog for this project
    (`folder` of `OpenProjectRequest`), which takes a folder, a Git URL, or a
    GitHub repository. A repository clones at once, and the folder is added
    when the clone finishes. With no connected host, the repository is added
    and not cloned.
  - **MCP servers**: the line has the sign-in state of the reader, or **Sign
    in** or **Approve**. The menu has **Choose tools** (the MCP servers page of
    this project), **Turn off for me**, **Sign out**, and **Remove from
    project**. The **+** opens `ProjectMcpPicker`: the servers of the person,
    the servers found on the host, then the catalog of the MCP servers page
    (`McpCatalog`). **Your servers** has the servers for all projects
    (`yourServers`), and **From your other projects** has the servers of other
    places. A server that shows **Connected** goes into the project with the
    sign-in that the person has already, because the project uses the same record
    (`project-mcp-servers.md`, "A project uses a server that the person has").
    In a shared project the other people still sign in with their own accounts.
    A server that is off in this project shows **Turn on**. A server of Solus
    shows **Works here**, because a project setup cannot name it. To get a new
    server with its own sign-in, the person adds the provider from the catalog.
    The catalog shows a provider also when the person has it. The found servers
    do not repeat a server that the person has. Its one
    field also takes an address, a command, or a JSON config
    (`readServerSource`). Solus keeps the names of the variables and never
    their values. "Plus your N servers for all projects" opens the MCP servers
    page.
  - **Issue sources**: the **+** is `TaskSourceAdd` of the Issues page, with
    its connect dialogs. An added source goes to the project and to your own
    sources. A click on a row opens the Issues page with only that source. A
    source that you do not have says **Add to your issues**, and the click adds
    it first. A source of yours that Solus cannot read shows the problem, such
    as **Needs sign-in**, with a **Connect** button when a connection fixes it.
    The **⋯** menu has **Open on GitHub** and **Remove from project**.
    A removed source stays in your own sources; the toast offers **Remove from
    your issues too**.
- **Delete.** The page menu has **Delete project** for each project that
  the person can delete (`canDeleteProject`: any project that is not shared,
  and a shared project that they can edit). A right-click on a row opens a
  menu with **Open project** and **Delete project**. Neither asks first: the
  project goes out of the list at once, and a toast gives **Undo**. Solus
  deletes the project when the toast closes (`deleteWithUndo`). Delete
  takes the project out of the picker too, and the folders stay on disk.
- **New project.** One dialog, the step `new` of the Open project dialog
  (`components/projects/NewProjectPanel.svelte`, `lib/new-project.svelte.ts`).
  **New project** on the Projects page, the composer, and Open project
  (opt+N) all open it.
  - **New folder** is the default. Type a project name. The icon and name
    are editable from the start. Location shows the full path that the host
    will create, using the same folder name rule as the host. Browse (⌘O)
    chooses the parent folder on the selected host. A host change resets
    the location to that host’s projects folder. Enter in the name field
    creates the folder, initializes Git, and saves the project.
  - **Use existing folders or Git** opens the folder and repository list.
    The Back arrow returns to the new folder form. Only the active choice
    supplies folders when the person creates the project.
    Search by name, path, or Git URL. Enter or a click chooses a row, and
    the same action removes it. Backspace in an empty field removes the last
    choice. Browse (⌘O) adds an existing folder. After the first choice,
    a name that no folder has gives the row **New folder**.
    A folder of a different project is dim and cannot be chosen.
  - **The suggested name** in the list comes from the first word that two or
    more folders share, or the name of the first folder. Clear a typed name
    to use the suggestion again.
  - **The icon** opens the fields of `ProjectBadgeEditor.svelte`.
  - **Share with** starts at **Only you**. It shows only to a person who can
    share.
  - The footer of the list shows the folder count, which folders stay private,
    or which repositories will clone. Errors appear above the actions.
  - The description is not in the dialog. The project page has it.
  - **Create project** (⌘Enter) makes the new folders and the record, and
    closes the dialog at once. The clones run after that
    (`projectsStore.setUp`). The project page shows "Cloning…" on each
    line, and the input bar shows the clone of the project of the chat.
    A chat moves to the project at once when it has a folder on a host; a
    project with only clones opens in the chat when the first clone is ready,
    if the chat has not started.
  - The project can change during the clones. Set up saves its folders over
    the latest copy (`savedOverEdits` in `execution/projects/project-set-up.ts`),
    so a rename, a removed folder, or a delete stays.

## 8. Migration

- An older record had a root for each checkout on each host. At the first start,
  each host moves the checkouts that have a key to `codebase_checkouts`, reads
  the remote of its own paths that have no key, and saves the record again. A
  host converts only its own paths, so the record is complete when each host
  has the new version. It then deletes the checkouts of other hosts. A client
  ignores the paths that an older host sends for a different host.
- Each project on a host becomes a signed-out project or a private project of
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

- Folders with no remote in a shared project: see `kept-folders.md`.
- Skills in the shared setup.
- A copy of a host folder to a different person or host.
- Set up from a client for a host that is offline.
- Project roles other than "edits" and "uses".

## 10. Open questions

1. **Mobile New project form.** The person can name a project, edit its icon,
   and choose a parent folder on the host. The app saves the project with its
   new Git folder. Existing folders and clones are separate choices on Add
   project.
2. **Rename in code.** Done on 2026-12-09: `ProjectEntry` is `FolderEntry`, and
   `Codebase` is `Project`. Saved names stay: the tables `codebases` and
   `codebase_checkouts`, the setting `codebaseNaming`, the activity
   `codebase_formed`, and `codebaseId` in the Solus API.

## 11. What is built

- **Contract.** `packages/contracts/src/shared-projects.ts`. A project record
  has `details` (`sharedProjectId`, `repositories`, `description`, `setup`)
  and each root can have a `repositoryKey`. A project is live with one folder,
  or with no folder and one or more repositories (`hasEnoughFolders`).
- **Host.** `projectSetUp` (`execution/projects/project-set-up.ts`) finds or
  clones each repository and writes the project record. The setup script
  (`execution/projects/project-setup-script.ts`) runs after Set up and as the
  setup card step "Run the project setup script" after a worktree or a task
  folder. It also runs with that label after a move to a new worktree or task
  folder (`execution/sessions/worktree-move.ts`; `solus_checkout_move` and Continue
  in worktree), never after a move back to the project folder. A failure is a
  note to the agent, and the move completes. The project instructions come after the project block for Claude,
  Codex, and ACP.
- **MCP servers.** At each run start, and when a person reads their servers
  (`integrationList`), the host keeps one integration record of each project
  server for that person, in the place `{ projectId }`
  (`integrations/project-servers.ts`). These records are the only state of a
  project server: the project panel and the project page read them from the
  one client store (`mcpStore.integrations`), and a record has
  `projectServer: true`. A change of the servers of a project sends
  `integration.changed` with `change: 'list'`, so each client reads the list
  again. A shared project is a
  project record on each host, so it needs no place of its own. A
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
- **Distinct folders.** On one host, a folder is in one live project only.
  Two roots overlap when they are the same folder or one is inside the other
  (`rootHeldElsewhere` in `client-core/src/projects.ts`). The host refuses a
  save that adds such a root (`saveProject`; a root that the stored copy has
  already is not checked), and the client store, the folder picker, Set up,
  `solus_project_update`, and project formation refuse it first with the text
  `"<path>" is in the project <name>. Remove it there first.` Set up does not
  use a checkout of a different project. When the project folder of a session
  is in a project, an attached repository goes into that project; formation
  makes no project when the attached folder is in a different one.
- **One client store.** `projectsStore`
  (`contexts/projects/projects.store.svelte.ts`) is the one store of projects
  on desktop and web. `projects` are the saved projects. `items` are all that a
  person sees: the saved projects, the shared projects, and the folders that no
  project holds. `ProjectCopies` (`project-copies.svelte.ts`) is its base class:
  it reads and sends the copy on each host, and no component uses it.
- **Desktop and web.** The Projects place (`opt+shift+=`): a full-page
  `ListPage` with the scopes, search, Sort, the filter "Not set up on this
  computer", and sections by access (`components/projects/`,
  `lib/project-rows.ts`); the project page beside the list; the New project
  dialog; and Your projects in the composer project picker. Settings →
  Codebases and the project switcher are removed.
- **Agent tools.** The project tools use the model of the Projects page
  (`execution/agents/tools/project-catalog.ts`): the projects of the
  person, the shared projects of the organization of the session, and each
  folder of the host that no project holds. `solus_project_list` has the scopes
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
3. Two projects that held the same folder before the rule below keep it. A
   session in that folder gets no project, and the host logs
   `codebase_overlap` one time. Solus does not change that data.
