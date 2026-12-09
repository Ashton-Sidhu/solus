# The MCP servers of one project

A person can make an MCP server available in all projects or in one project,
move it between the two, and turn a server on or off in one project. They do
this in Settings → MCP, in the project panel, from the command palette, and
through an agent. Upstream behavior:
[pingdotgg/t3code#45362](https://github.com/pingdotgg/t3code/pull/45362).

## Vocabulary

- **Available in** — where a server can join runs. One of:
  - **All projects** — an integration with no `projectKey`. It joins every run
    of its owner, a chat included.
  - **One project** — an integration with a `projectKey`. It joins only the
    runs of that project, a worktree of it included (a **project server**).
- **On in this project** — the project switch. `offInProjects` is the list of
  the projects where the owner turned the server off. The server joins no run
  of those projects. Every other project and every chat keep it.
- **Move** — a change of *Available in*: from one project to all projects, or
  from all projects to one project.

The project key is `resolveProjectKey(projectRoot)`, the `key` of the host's
`ProjectEntry`. A client gets it from the host (`integrationPlace`, decision
11) and gives it no meaning of its own. Every integration is one person's
(access-model.md, D3), so each switch is one person's too.

## The contract

A **place** (`IntegrationPlace`) is `{ projectPath }`, a folder of a project
on the host, or `{ codebaseId }`. The host resolves it; a guest's path must be
in the guest's scope.

- `integrationPlace(place)` answers the keys of the place on the host
  (`IntegrationPlaceKeys`): a project's key, or a codebase's id with its member
  projects (path, name, key). Each client builds its scope from that answer.
- `integrationUpdate` takes two more fields. A request gives one of them, and
  no other change with it.
  - `inPlace: { place, enabled }` — the switch of a project or a codebase.
  - `availableIn: 'all_projects' | place` — the move.
- `integrationCreate` takes `projectPath` or `codebaseId`, for a URL server and
  for a command: an add in the scope of a place makes a server of that place.
- `integrationPromptList` and `integrationResourceList` take `codebaseId`: a
  composer in a codebase session lists the codebase's servers.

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
   `offInProjects`. A project key is a hash of a path on this host.
5. **The kind stays.** A replace keeps the kind of the record. To change a
   command to an address, remove the server and add it again.
6. **A new project server replaces the server of the same name.** A new
   project server turns off the all-projects server of the same name in that
   project, so each tool shows once. A remove does not turn it on again.
7. **A move keeps the record.** The id, the slug, the sign-ins, and the tool
   switches stay, so the tool names stay. A move:
   - **to all projects** clears `projectKey` and `projectName`, and adds a URL
     server to the agent profile (a command is never a profile entry, §7.8).
     It refuses when the person has another all-projects server of the same
     name: two would give the same tools. It keeps `offInProjects`, so a
     server that was off in its project stays off there. A command needs
     `host.admin`, because the command then runs in every project.
   - **to one project** sets `projectKey` and `projectName`, removes the
     server from the agent profile first (so no host's next pull brings it
     back), and clears `offInProjects`: the server is on in its one project.
   - does not change the working directory of a command. Its `cwd` stays as
     the person or the add gave it.
8. **No switch for all projects.** A server for all projects has no "off
   everywhere" state. To stop it everywhere, the person removes it.

## Codebases (product decision, 2026-11-29)

A codebase (docs/plans/codebases.md) is a third place, beside all projects and
one project, with the same choices.

- **Available in a codebase** — an integration with a `codebaseId` (and
  `codebaseName` for the row). It joins only the runs of sessions in that
  codebase. A record has a `projectKey` or a `codebaseId`, never both.
- **On in this codebase** — `offInCodebases`, the codebase ids where the owner
  turned the server off. A codebase id is the same on every host.
- **The servers of a codebase** are the union of: the servers for all
  projects, the servers of the codebase, and the project servers of every
  member project on this host (each root that is a project, and each
  repository inside a container root).
9. **A codebase session follows the codebase only.** A run of a session in a
   codebase gets the servers of the codebase that are not off in it. The
   project switches of its members do not apply to it; they apply to plain
   project sessions.
10. **The most specific server of a name wins in a codebase run.** A server for
    all projects is left out of a codebase run when a server of the codebase,
    or a project server of a member, with the same name joins it. This is the
    rule of decision 6 for a place with many projects. It is read at each run,
    so turning the replacing server off in the codebase brings the other back.
11. **The host resolves a place.** A client does not compute a project key.
    `integrationPlace({ projectPath } | { codebaseId })` answers the keys of a
    place on this host: one project key, or the codebase id and the keys of
    its member projects. Every client reads its scope through it, so a project
    that is not on the host's project list, and a container, work too.
12. **Discovery follows the place.** "On your hosts" in a codebase scope reads
    the config files of every member project.
13. **A move to a codebase** works as decision 7: it clears `projectKey` and
    `offInProjects`, sets `codebaseId`, and leaves the agent profile. A codebase
    record is host state, as a project record is.

## Clients

Desktop and web share the Svelte workspace UI. Mobile has the switch only
(product decision, 2026-11-29).

- **Settings → MCP** uses the scope control of the other tabs ("Applying
  settings for [All projects ▾] on [host ▾]", `supportsProjectScope`). On this
  page only, the chip also lists codebases; the link is
  `settings/mcp/codebase:<id>`. `SettingsTabMcpScope` resolves the place, then
  mounts the page for it.
  - **Where it runs** is a submenu of each row's menu, in every scope. Its
    trigger gives the answer: "All projects", "All projects · 2 off", or the
    name of its one place ("solus", "solus · off"). It lists a check for each
    project and codebase of the host, and "All projects" above them; it stays
    open while the person checks. A check is where the server joins runs:
    - A server for all projects: a check is the switch of that place.
      "All projects" turns it on in every place.
    - A server of one place: only that place is checked. Clearing it is the
      switch there. Checking a second place makes the server available in all
      projects and turns it off in each place not checked: the switches go
      first and the move last, so no unchecked place gets it. A new project
      then gets it too. Checking a place while its own place is off moves it
      there. A command widens only for `host.admin` (decision 7).
    The menu has no other move items: this list is the one way.
  - **All projects:** every server.
  - **One project or codebase:** the servers that can join its runs. Each row
    also has the switch of that place. A replaced server shows "Replaced
    here". Add server and Connect make a server of that place.
  - On your hosts reads the files of the scope's project, or of each member
    project of the codebase (one group for each member).
- **Project panel → Environment** has an "MCP servers" row with the count that
  joins the runs of the session's codebase, else its project. Its menu has the
  switch of each server there and "Manage in Settings". The row shows only
  when the place has at least one server: not for a chat, a place with no
  server, or before the host answered.
- **Command palette:** "Turn off <server> in this project" (or "in this
  codebase") and "Turn on …", for the place of the active session.
- **Composer:** the `/` prompts and the `@` resources of a codebase session
  come from the codebase's servers.
- **Mobile:** the project switch for the project of the open thread, in the
  **MCP servers** menu of the thread header. Its top line gives the count on
  in the project; each server shows "All projects" or "This project". The menu
  shows only when the project has at least one server, as the project panel row.

## The agent tools

Two tools replace `read_project_mcp_servers` and `update_project_mcp_server`.
They use the words of the UI.

`scope` is `project` (at `path`, default the session's project), `codebase`
(`codebase`, default the session's codebase), or `all_projects`.

- `solus_mcp_servers_read({ scope?, path?, codebase? })`. The default scope is the
  session's codebase, else its project.
  - In a project or a codebase: the servers that can join its runs, each with
    `availableIn`, `enabled` there, and `replaced` in a codebase.
  - `all_projects`: every server of the person, each with `availableIn`,
    `place`, and `offIn` (the names of the projects and codebases).
- `solus_mcp_server_update({ name, scope, path?, codebase?, server })`. `scope` is
  required, so the agent always says where a change goes.
  - `server: null` removes the server of that scope. In a place it refuses a
    server for all projects, or a member's: it gives the switch.
  - `{ enabled }` alone sets the switch of a project or codebase (decision 8).
  - `url` (with `auth` or `header_names`) or `command` (with `args` and
    `env_names`) adds or replaces the server of that name in that scope.
  - `{ move_to }` alone moves the server of that name from `scope` to another
    scope; `path` or `codebase` names the new place (decisions 7 and 13).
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
- The members of a codebase are read from the host's disk at each run start
  and each `integrationPlace`. A repository cloned into a container joins the
  next run.
- A codebase spans hosts. Each host resolves only its own members, so the
  servers of a codebase on one host do not reach its runs on another host.

## The servers of a project's shared setup (projects.md §6.3)

A project names MCP servers in its shared setup (`ProjectSetup.mcpServers`):
an address, or a command with its arguments, and the names of the values that
it needs. The values stay personal.

- **One record for each person.** At each run start in a project, the host
  makes or updates one integration record for each server of the project, for
  the person who runs the turn (`integrations/project-servers.ts`). The record
  is a server of the codebase of the session (`codebaseId`), so the gateway,
  the vault, the sign-in, the codebase switch, Settings → MCP, and the project
  panel use it as any other codebase server. The `kv` table links the record
  to the name of the project server. A server that leaves the project loses
  its record at the next run start.
- **The place is the codebase.** A shared project on a host is one codebase
  record (`codebase.project.projectId`), and a local project is a codebase
  record too. Thus `{ codebaseId }` is the place of a project server, and the
  contract has no `{ projectId }` place.
- **A server of the same name.** When the person has their own server of the
  same name in the codebase, the project server does not join. Their own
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
  again; a change of the folder does not. The project panel shows **Needs
  approval** until then.
