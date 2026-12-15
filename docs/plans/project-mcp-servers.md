# The MCP servers of a folder and a project

A person can make an MCP server available in all projects or in one folder,
move it between the two, and turn a server on or off in one folder. They do
this in Settings → MCP, in the project panel, from the command palette, and
through an agent. Upstream behavior:
[pingdotgg/t3code#45362](https://github.com/pingdotgg/t3code/pull/45362).

## Vocabulary

- **Available in** — where a server can join runs. One of:
  - **All projects** — an integration with no `folderKey`. It joins every run
    of its owner, a chat included.
  - **One folder** — an integration with a `folderKey`. It joins only the
    runs of that folder, a worktree of it included (a **folder server**).
- **On in this folder** — the folder switch. `offInFolders` is the list of
  the folders where the owner turned the server off. The server joins no run
  of those folders. Every other folder and every chat keep it.
- **Move** — a change of *Available in*: from one folder to all projects, or
  from all projects to one folder.

The folder key is `resolveProjectKey(projectRoot)`, the `key` of the host's
`FolderEntry`. A client gets it from the host (`integrationPlace`, decision
11) and gives it no meaning of its own. Every integration is one person's
(access-model.md, D3), so each switch is one person's too.

## The contract

A **place** (`IntegrationPlace`) is `{ projectPath }`, a folder
on the host, or `{ projectId }`. The host resolves it; a guest's path must be
in the guest's scope.

- `integrationPlace(place)` answers the keys of the place on the host
  (`IntegrationPlaceKeys`): a folder's key, or a project's id with its member
  folders (path, name, key). Each client builds its scope from that answer.
- `integrationUpdate` takes two more fields. A request gives one of them, and
  no other change with it.
  - `inPlace: { place, enabled }` — the switch of a folder or a project.
  - `availableIn: 'all_projects' | place` — the move.
- `integrationCreate` takes `projectPath` or `projectId`, for a URL server and
  for a command: an add in the scope of a place makes a server of that place.
- `integrationPromptList` and `integrationResourceList` take `projectId`: a
  composer in a project session lists the project's servers.

## Decisions

1. **One writer.** Each change goes through `IntegrationWrites`, as Settings
   and Found do. The probe, the events, the CLI skip log, and the gateway see
   each change in the same way.
2. **No command starts silently.** A command needs `host.admin`
   (`mayRunCommands`). An agent's write needs approval, so the person sees the
   command. Solus never starts a command that an agent gave. The person reads
   it and starts it in Settings → MCP (mcp-first-class.md §7.5).
3. **Credentials.** The agent gives names only. The person gives the values in
   the connect card (`reportIntegrationConnection`), into the vault.
4. **The switch is host state.** The agent profile does not carry
   `offInFolders`. A folder key is a hash of a path on this host.
5. **The kind stays.** A replace keeps the kind of the record. To change a
   command to an address, remove the server and add it again.
6. **A new folder server replaces the server of the same name.** A new
   folder server turns off the all-projects server of the same name in that
   folder, so each tool shows once. A remove does not turn it on again.
7. **A move keeps the record.** The id, the slug, the sign-ins, and the tool
   switches stay, so the tool names stay. A move:
   - **to all projects** clears `folderKey` and `folderName`, and adds a URL
     server to the agent profile (a command is never a profile entry, §7.8).
     It refuses when the person has another all-projects server of the same
     name: two would give the same tools. It keeps `offInFolders`, so a
     server that was off in its folder stays off there. A command needs
     `host.admin`, because the command then runs in every folder.
   - **to one folder** sets `folderKey` and `folderName`, removes the
     server from the agent profile first (so no host's next pull brings it
     back), and clears `offInFolders`: the server is on in its one folder.
   - does not change the working directory of a command. Its `cwd` stays as
     the person or the add gave it.
8. **No switch for all projects.** A server for all projects has no "off
   everywhere" state. To stop it everywhere, the person removes it.

## Projects (product decision, 2026-11-29)

A project (docs/plans/projects.md) is a third place, beside all projects and
one folder, with the same choices.

- **Available in a project** — an integration with a `projectId` (and
  `projectName` for the row). It joins only the runs of sessions in that
  project. A record has a `folderKey` or a `projectId`, never both.
- **On in this project** — `offInProjects`, the project ids where the owner
  turned the server off. A project id is the same on every host.
- **The servers of a project** are the union of: the servers for all
  projects, the servers of the project, and the folder servers of every
  member folder on this host (each root that is a folder, and each
  repository inside a container root).
9. **A project session follows the project only.** A run of a session in a
   project gets the servers of the project that are not off in it. The
   folder switches of its members do not apply to it; they apply to plain
   folder sessions.
10. **The most specific server of a name wins in a project run.** A server for
    all projects is left out of a project run when a server of the project,
    or a folder server of a member, with the same name joins it. This is the
    rule of decision 6 for a place with many folders. It is read at each run,
    so turning the replacing server off in the project brings the other back.
11. **The host resolves a place.** A client does not compute a folder key.
    `integrationPlace({ projectPath } | { projectId })` answers the keys of a
    place on this host: one folder key, or the project id and the keys of
    its member folders. Every client reads its scope through it, so a folder
    that is not on the host's folder list, and a container, work too.
12. **Discovery follows the place.** "On your hosts" in a project scope reads
    the config files of every member folder.
13. **A move to a project** works as decision 7: it clears `folderKey` and
    `offInFolders`, sets `projectId`, and leaves the agent profile. A project
    record is host state, as a folder record is.

## Clients

Desktop and web share the Svelte workspace UI. Mobile has the switch only
(product decision, 2026-11-29).

- **Settings → MCP** uses the scope control of the other tabs ("Applying
  settings for [All projects ▾] on [host ▾]", `supportsProjectScope`). On this
  page only, the chip also lists projects; the link is
  `settings/mcp/project:<id>`. `SettingsTabMcpScope` resolves the place, then
  mounts the page for it.
  - **Where it runs** is a submenu of each row's menu, in every scope. Its
    trigger gives the answer: "All projects", "All projects · 2 off", or the
    name of its one place ("solus", "solus · off"). It lists a check for each
    folder and project of the host, and "All projects" above them; it stays
    open while the person checks. A check is where the server joins runs:
    - A server for all projects: a check is the switch of that place.
      "All projects" turns it on in every place.
    - A server of one place: only that place is checked. Clearing it is the
      switch there. Checking a second place makes the server available in all
      projects and turns it off in each place not checked: the switches go
      first and the move last, so no unchecked place gets it. A new folder
      then gets it too. Checking a place while its own place is off moves it
      there. A command widens only for `host.admin` (decision 7).
    The menu has no other move items: this list is the one way.
  - **All projects:** every server.
  - **One folder or project:** the servers that can join its runs. Each row
    also has the switch of that place. A replaced server shows "Replaced
    here". Add server and Connect make a server of that place.
  - On your hosts reads the files of the scope's folder, or of each member
    folder of the project (one group for each member). Each server has one
    row. In a narrow pane, the address or command goes below the name.
- **Project panel → Environment** has an "MCP servers" row with the count that
  joins the runs of the session's project, else its folder. Its menu has the
  switch of each server there and "Manage in Settings". The row shows only
  when the place has at least one server: not for a chat, a place with no
  server, or before the host answered.
- **Command palette:** "Turn off <server> in this project" and
  "Turn on …", for the place of the active session.
- **Composer:** the `/` prompts and the `@` resources of a project session
  come from the project's servers.
- **Mobile:** the folder switch for the folder of the open thread, in the
  **MCP servers** menu of the thread header. Its top line gives the count on
  in the folder; each server shows "All projects" or "This project". The menu
  shows only when the folder has at least one server, as the project panel row.

## The agent tools

Two tools replace `read_project_mcp_servers` and `update_project_mcp_server`.
They use the words of the UI.

`scope` is `folder` (at `path`, default the session's folder), `project`
(`project`, default the session's project), or `all_projects`.

- `solus_mcp_servers_read({ scope?, path?, project? })`. The default scope is the
  session's project, else its folder.
  - In a folder or a project: the servers that can join its runs, each with
    `availableIn`, `enabled` there, and `replaced` in a project.
  - `all_projects`: every server of the person, each with `availableIn`,
    `place`, and `offIn` (the names of the folders and projects).
- `solus_mcp_server_update({ name, scope, path?, project?, server })`. `scope` is
  required, so the agent always says where a change goes.
  - `server: null` removes the server of that scope. In a place it refuses a
    server for all projects, or a member's: it gives the switch.
  - `{ enabled }` alone sets the switch of a folder or project (decision 8).
  - `url` (with `auth` or `header_names`) or `command` (with `args` and
    `env_names`) adds or replaces the server of that name in that scope.
  - `{ move_to }` alone moves the server of that name from `scope` to another
    scope; `path` or `project` names the new place (decisions 7 and 13).
  - Every call needs approval.

`solus_mcp_server_add` (bring in a server that the agent installed for its CLI) and
`connect_integration` (the catalog and its sign-in) stay as they are. They are
not scope tools: `solus_mcp_server_add` takes the scope from the config file.

## Running threads

A change reaches a turn that starts after it, on every provider:

- **Claude** starts a new query on each turn, with that turn's MCP servers.
- **Antigravity** keeps a key of the tools that each live session listed, and
  opens the session again when a turn's key differs (`acp-backend.ts`).
- **Codex** keeps a loaded thread's MCP servers, their tool lists, and its
  developer instructions: `thread/resume` of a loaded thread only rejoins it.
  `codex-loaded-threads.ts` keeps, for each loaded thread, a digest of what
  Codex holds (each tool's name, description, schema, and direct or deferred
  place; the MCP servers' instructions; the CLI copies that it turns off). A
  turn with another digest unloads the thread (`thread/unsubscribe`, then
  `thread/closed`), and its resume loads the thread again with the new tools.
  The app-server runs with `thread_unload_delay_secs=0`, so the close comes at
  once. The digest is also in the address of the `solus` server, because Codex
  keeps an HTTP server's tool list by its address. A thread with a background
  command or sub-agent keeps its tools, because an unload ends them; the first
  turn after they end loads it again. A thread that Codex loaded to read its
  history, or for a compaction, has unknown tools, so its next turn loads it
  again.

## Limits

- The switch controls the servers that Solus gives a run. A copy of the same
  server in the CLI's own config file is the CLI's. A run that skips no Solus
  copy of it keeps the CLI copy (mcp-first-class.md §8.5).
- The members of a project are read from the host's disk at each run start
  and each `integrationPlace`. A repository cloned into a container joins the
  next run.
- A project spans hosts. Each host resolves only its own members, so the
  servers of a project on one host do not reach its runs on another host.

## The servers of a project's shared setup (projects.md §6.3)

A project names MCP servers in its shared setup (`ProjectSetup.mcpServers`):
an address, or a command with its arguments, and the names of the values that
it needs. The values stay personal.

- **One record for each person.** At each run start in a project, the host
  makes or updates one integration record for each server of the project, for
  the person who runs the turn (`integrations/project-servers.ts`). The record
  is a server of the project of the session (`projectId`), so the gateway,
  the vault, the sign-in, the project switch, Settings → MCP, and the project
  panel use it as any other project server. The `kv` table links the record
  to the name of the project server. A server that leaves the project loses
  its record at the next run start.
- **A project uses a server that the person has.** A server for all projects
  with the name, the address or command, and the value names of the project
  server is the record of that project server (`servesProject`). The host makes
  no second record, and the person does not sign in again. If the setup gets a
  different address, the server does not match, and the host makes a new record
  with its own sign-in. A record that the host made for the project before
  stays in use.
- **The picker uses "Where it runs".** To use a connected server of a different
  project, the picker makes the change of that menu (`mcpCheckChange`): the
  server is available in its own project and in this one, and it is off in the
  other projects and folders of that time. The catalog gives a new server a
  free name, such as **Linear 2**, so it does not match the server that the
  person has.
- **A shared project that the host did not read yet.** After a start, the host
  has no copy of the shared projects until it reads them. Until then it does
  not change the servers of a shared project.
- **The place is the project.** A shared project on a host is one project
  record (`project.details.sharedProjectId`), and a local project is a project
  record too. Thus `{ projectId }` is the place of a project server.
- **A server of the same name.** When the person has their own server of the
  same name in the project, the project server does not join. Their own
  server joins.
- **Sign-in.** The values go into the vault, as for each other server: an
  address with value names takes them as headers; a command takes them as
  environment variables. A server that needs a sign-in shows **Needs
  sign-in** in the project panel, and the session shows the connect card once.
- **Approval of a command.** A command runs on the person's host, and only for
  an administrator of the host. It does not join a run, and it does not start,
  until the person approves it. The connect card of the session shows the
  command with **Approve and start**; Start in Settings → MCP approves it too.
  The host keeps each approval for the person and the hash of the command and
  its arguments (`stdio:<hash>`). A change of the command or its arguments asks
  again; a change of the project does not. The project panel shows **Needs
  approval** until then.
