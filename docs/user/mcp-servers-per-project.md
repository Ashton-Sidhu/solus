# MCP servers per project and codebase

Each MCP server is available in **all projects**, in **one project**, or in
**one codebase**. A server for all projects can be off in some projects and
codebases.

A session in a codebase gets the servers of the codebase: the servers for all
projects, the codebase's own servers, and the servers of each of its projects.
The codebase's switches decide; the switches of its projects apply only to
sessions in one project. When a project's server has the same name as a server
for all projects, the project's server is used in the codebase.

## Settings → Data connections

The top of the page says "Applying settings for [All projects ▾] on [host ▾]".

- **All projects** lists every server. A server of one project shows
  "Only in <project>". A server that is off in some projects shows
  "Off in <projects>". Click that label to turn it on there again.
- **A project or a codebase** (the chip lists codebases on this page) lists
  the servers that can join its runs. Each row has a switch for that project only. "Replaced here" shows
  when the project has its own server with the same name. A server that you
  add or connect here is available in that project only.

Under **Installed**, servers with OAuth or CLI sign-in appear under **Signed in** or **Needs sign-in** according to your connection on the selected host. **Other servers** includes servers with stored values, servers that need no sign-in, and servers whose connection state is unknown. If all rows belong to Other servers, the list omits the heading. Open **On your hosts** to see servers found in configuration files.

To move a server, open its menu (⋯):

- **Make available in all projects** — on a server of one project.
- **Limit to <project or codebase>** — while a project or a codebase is
  selected at the top of the page.

A move keeps the sign-in and the tool switches of the server. To make a
command available in all projects, you must be an administrator of the host.

## The project panel

Environment → **MCP servers** shows how many servers are on in the codebase of
the session, or in its project. Click it to turn each server on or off in that project, or to
open Settings → Data connections for that project. The row shows only when the project has
at least one server, so a chat or a project with no server has no row. You can hide the row in the panel's item list.

## The command palette

Open the palette and type the name of a server: "Turn off <server> in this
project" or "Turn on <server> in this project".

## Mobile

On **Settings → Agent profile**, select an environment to see its installed servers grouped by sign-in state. Each row shows the server’s connection status and project scope.

In the header of a project thread that has MCP servers, the **MCP servers**
menu shows how many are on in the thread's project. Tap a server to turn it on or off in
that project only.

## Agents

An agent uses `solus_mcp_servers_read` and `solus_mcp_server_update`. Each change names its
scope, `project`, `codebase`, or `all_projects`, and you approve each change. Solus does not
start a command that an agent added: you start it in Settings → Data connections.
