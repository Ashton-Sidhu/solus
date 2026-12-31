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

To move a server, open its menu (⋯):

- **Make available in all projects** — on a server of one folder.
- **Limit to <folder or project>** — while a folder or a project is
  selected at the top of the page.

A move keeps the sign-in and the tool switches of the server. To make a
command available in all projects, you must be an administrator of the host.

## Edit a project's server

On the project's page, open the menu of the server and select **Edit**. Each
argument of a command has its own field, so spaces, quotes, and empty arguments
stay exactly as you type them. A flag such as `--region` shows beside its value.
This is only for reading: Solus always sends the arguments in the order shown.

Press Enter to go to the next argument, or Shift+Enter for a new line in the
same argument. To change the order, drag a row, or press Alt+Up or Alt+Down.

Everyone in the project gets the change. Saved values stay, but each person
approves a changed command before it starts. If you change a URL to a
different host, each person signs in again.

## Connect a second account

Add the same server again and give it a name that identifies the account. Sign in separately for each connection. Each has its own tool choices. Renaming a connection leaves its tool prefix unchanged.

For a server on a LAN or VPN, choose a host that can reach it. If you import a configuration with environment variables, those variables must be available on that host. Only a host administrator can import these references.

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

If Solus cannot verify a skill’s files, select the skill again to load the latest version.

## The command palette

Open the palette and type the name of a server: "Turn off <server> in this
project" or "Turn on <server> in this project".

## Mobile

On **Settings → Agent profile**, select an environment to see its installed servers grouped by sign-in state. Each row shows the server’s connection status and project scope.

In the header of a project thread that has MCP servers, the **MCP servers**
menu shows how many are on in the thread's project, or in its folder. Tap a server to turn it on or off
there only.

You can also ask an agent to change a server’s scope. You approve each change. If the agent adds a command, start it yourself in **Settings → Data connections**.
