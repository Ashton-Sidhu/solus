# MCP servers per folder and project

Each MCP server is available in **all projects**, in **one folder**, or in
**one project**. A server for all projects can be off in some folders and
projects.

A session in a project gets the servers of the project: the servers for all
projects, the project's own servers, and the servers of each of its folders.
The project's switches decide; the switches of its folders apply only to
sessions in one folder. When a folder's server has the same name as a server
for all projects, the folder's server is used in the project.

## Settings → Data connections

The top of the page says "Applying settings for [All projects ▾] on [host ▾]".

- **All projects** lists every server. A server of one folder shows
  "Only in <folder>". A server that is off in some folders shows
  "Off in <folders>". Click that label to turn it on there again.
- **A folder or a project** (the chip lists projects on this page) lists
  the servers that can join its runs. Each row has a switch for that place only. "Replaced here" shows
  when the place has its own server with the same name. A server that you
  add or connect here is available in that place only.

Under **Installed**, servers with OAuth or CLI sign-in appear under **Signed in** or **Needs sign-in** according to your connection on the selected host. **Other servers** includes servers with stored values, servers that need no sign-in, and servers whose connection state is unknown. If all rows belong to Other servers, the list omits the heading. Open **On your hosts** to see servers found in configuration files.

To move a server, open its menu (⋯):

- **Make available in all projects** — on a server of one folder.
- **Limit to <folder or project>** — while a folder or a project is
  selected at the top of the page.

A move keeps the sign-in and the tool switches of the server. To make a
command available in all projects, you must be an administrator of the host.

## The project panel

Environment → **MCP servers** shows how many servers are on in the project of
the session, or in its folder. Click it to turn each server on or off there, or to
open Settings → Data connections for that place. The row shows only when the place has
at least one server, so a chat or a place with no server has no row. You can hide the row in the panel's item list.

## Use an MCP skill

On desktop, web, or mobile, type `/` at the start of a message. Select a skill
from a server that is on for this project. For example, the menu can show
`/team:skill:review`. Solus adds the skill URI to the draft. Add your request
and send the message. To cancel, delete the command and URI.

You can also enter a command with a known URI if the server does not list the
skill. For example, enter `/team:skill:review <skill://review/SKILL.md> Check the diff`.
Without a URI, the name must match exactly one skill on that server.

Solus reads the [MCP skill](https://modelcontextprotocol.io/extensions/skills/overview)
when its turn starts. It checks the instructions against the server's metadata.
For this turn, the agent can read supporting files from that skill through
`read_mcp_skill_file`. This replaces the general MCP resource tools for the turn.
Solus checks each file against the manifest when the server supplies one.
Dynamic skills have no file digests. A failed check stops the read. Select the
skill again to load the current version.

## The command palette

Open the palette and type the name of a server: "Turn off <server> in this
project" or "Turn on <server> in this project".

## Mobile

On **Settings → Agent profile**, select an environment to see its installed servers grouped by sign-in state. Each row shows the server’s connection status and project scope.

In the header of a project thread that has MCP servers, the **MCP servers**
menu shows how many are on in the thread's project, or in its folder. Tap a server to turn it on or off
there only.

## Agents

An agent uses `solus_mcp_servers_read` and `solus_mcp_server_update`. Each change names its
scope, `folder`, `project`, or `all_projects`, and you approve each change. Solus does not
start a command that an agent added: you start it in Settings → Data connections.
