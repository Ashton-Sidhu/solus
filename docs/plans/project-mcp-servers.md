# The MCP servers of one project

An agent can add, replace, and remove an MCP server for one project, and can
turn a server on or off in one project. Upstream behavior:
[pingdotgg/t3code#45362](https://github.com/pingdotgg/t3code/pull/45362).

## Vocabulary

- **Project server** — an integration with a `projectKey`. It joins only the
  runs of that project, a worktree of it included (mcp-first-class.md §8.4).
- **Inherited server** — an integration with no `projectKey`. It joins every
  run of its owner.
- **Project switch** — the `offInProjects` list of an integration: the project
  keys where its owner turned it off. The server joins no run of those
  projects. Every other project and every chat keep it.

The project key is `resolveProjectKey(projectRoot)`, the key that project
integrations already use. Every integration is one person's (access-model.md,
D3), so each switch is one person's too.

## The tools

- `read_project_mcp_servers({ path? })` lists the project servers and the
  inherited servers, each with `enabled` for that project. It shows no value of
  a credential: no record holds one.
- `update_project_mcp_server({ path?, name, server })`:
  - `server: null` removes the project server of that name. It refuses an
    inherited server: that server is the person's for all their work.
  - `{ enabled }` alone sets the project switch of the project server of that
    name, else of the inherited one.
  - `url` (with `auth` or `header_names`) adds or replaces a project server at
    an address, through `IntegrationWrites.addServer` or `changeAddress`.
  - `command` (with `args` and `env_names`) adds or replaces a project command,
    through `IntegrationWrites.addCommand` or `changeCommand`.
  - A new project server turns off the inherited server of the same name in
    that project, so each tool shows once. A remove does not turn it on again;
    the answer says that it is still off.

`path` defaults to the project of the session. The project must be one that
`list_projects` lists for the person of the turn (`personProjectHolding`).

## Decisions

1. **One writer.** Each change goes through `IntegrationWrites`, as Settings
   and Found do. The probe, the events, the CLI skip log, and the gateway see
   each change in the same way. The removal moved from the handler into
   `IntegrationWrites.remove`, so the handler and the tool remove a record in
   the same way.
2. **No command starts silently.** A command needs `host.admin`
   (`mayRunCommands`), and the tool needs approval, so the person sees the
   command. Solus never starts a command that an agent gave. The person reads
   it and starts it in Settings → MCP. Until then, a run gets no tools from it
   (mcp-first-class.md §7.5).
3. **Credentials.** The agent gives names only: header names or environment
   variable names. The person gives the values in the connect card
   (`reportIntegrationConnection`), into the vault. The tool does not resolve
   `${NAME}` references or `secretRef` values. Another change owns that. The
   tool does not change how the gateway reads a credential.
4. **The switch is host state.** The agent profile does not carry
   `offInProjects`. A project key is a hash of a path on this host.
5. **The kind stays.** A replace keeps the kind of the record. To change a
   command to an address, remove the server and add it again.

## Limits

- Settings does not show the project switch yet. The agent reads it with
  `read_project_mcp_servers`. Clients receive `offInProjects` on each
  integration.
- The switch controls the servers that Solus gives a run. A copy of the same
  server in the CLI's own config file is the CLI's. A run that skips no Solus
  copy of it keeps the CLI copy (mcp-first-class.md §8.5).
