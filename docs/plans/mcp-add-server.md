# Add an MCP server

How a person adds an MCP server that is not in the catalog. It applies to the
Settings → MCP add dialog and to the connect card in a conversation. The
design is on the Paper page "MCP · Add server flow" (screens T1–T4).

## One timeline

The add dialog is one timeline (`StepRail`, the onboarding timeline style):

1. **Server.** One field. It takes an address, a command, or the JSON from a
   server's setup page.
2. **Sign in.** For a command, this step is **Start and test**.
3. **Choose tools.**

A done step folds to one line that says what the person chose. While the step
is not finished, **Change** on the done Server step goes back to the field and
removes the server that this dialog added. `lib/connect-timeline.ts` gives the
state of each step.

## The one field

`@solus/contracts/integrations/server-source` reads the field:

- Text that starts with `scheme://` is an address. The add form refuses an
  address that is not http or https.
- Text that starts with `{`, or a `"name": { … }` fragment, is JSON. Solus
  reads `mcpServers` (Claude Code, Cursor, Claude Desktop), `servers` (VS
  Code), a table of servers by name, or one entry. It reads one server only.
  JSON that names more servers is refused, and the refusal says why.
- Text that is still the start of `http://` or `https://`, such as `https:`,
  is an address that the person is typing. It is neither an address nor a
  command yet.
- All other text is a command line.

A label at the end of the field shows what Solus reads: **Server URL** or
**Command**. A command also shows in a mono font, with its own fields below.
A half-typed address shows no label and no command fields.

When the person pastes JSON, the field shows the address or the command line
that the JSON names. The JSON also fills the rest of the form: the name, the
folder, the environment variable names and values, the header names and
values, and a static OAuth client ID (`oauth.clientId`, which
`claude mcp add --client-id` writes). The paste form keeps the name of a
value that contains `${…}` and leaves its value field empty. A callout tells
the person that the form was filled from the config.

### Host environment credentials in Found

Import a server from **Settings → MCP → Found** to use variables already
set on the host. In a config file, use `${NAME}`, `${env:NAME}`, or
`${NAME:-default}` in a command's `env` values or an HTTP server's `headers`
values. For example, use `"Authorization": "Bearer ${MCP_TOKEN}"`. A default
applies when the variable is unset or empty. Use a non-secret default.
Codex entries can also use `env_vars`, `env_http_headers`, and
`bearer_token_env_var`.

Select the host that runs the server. Solus reads its process environment
first and checks its login shell on macOS and Linux for missing exports.
Only a host administrator can test or import references. The host keeps the
templates and resolves them when it opens a connection or starts the command.
A missing variable prevents that start and the error names the variable.
Solus sends the resolved values to the MCP server and keeps them out of
settings, the vault, client records, and logs. The option to copy literal
values still saves them in the person's vault. Enter commands, arguments,
working folders, and server addresses directly.

## Check first, then ask

An address goes to the host's check when the person selects Continue, with
the sign-in method set to Automatic. A static client ID goes with Automatic,
so it applies only when the host finds OAuth. Header names from the JSON make
it a `headers` server. The person sees the full address form, with its sign-in
method, only when the host refuses the address
("Change the address or sign-in method").

The selected host connects to the MCP server and checks its OAuth metadata.
Both can use HTTP or HTTPS on public or private networks. For a server on
a LAN or VPN, select a host that can reach that network. HTTP sends
credentials and tool data without encryption. Use HTTPS on untrusted networks.

When a server does not register Solus by itself, the sign-in step shows a
warning callout and the OAuth client fields. The redirect URL is
`INTEGRATION_OAUTH_LOOPBACK_URL` (`docs/plans/mcp-oauth-callback.md`).

## The connect card

The card's "Add the server" step has the same field. The card adds an address
in place, with the client ID or headers from the JSON (`urlSourceAdd`). A
command runs as code on the host, and only an administrator can add one. So
for a command, the card shows a note and **Open in Settings**. That opens the
add dialog on the same host, with the field already filled
(`mcpPageRequest.askAddServer(source)`).

## Style

- Notes and warnings use the callout card (`MarkdownAlert`, `.prose-callout`),
  not grey cards inside the dialog or the card.
- Monospace is only for the command line and the environment variable names.

## A command's server card

An installed command opens as a card in the Installed list.

- **Header.** The name and the process state show one time. The row shows
  a labeled Start, Start again, Stop, or Cancel button even when closed.
  Start runs the command and checks its tools. The green check means "Running".
- **Controls.** In the open card, the buttons appear below the command.
  Test again has a text label. The status message moves below the controls
  when the pane is narrow.
- **Stop when idle.** A menu beside the controls sets when the host
  stops the command if no call uses it: after 5, 10 (the default), or 30
  minutes, after 1 hour, or never (`Integration.idleStop`). A server that keeps
  state between calls, such as a browser or a database connection, needs
  "Never". A command set to never stop is not stopped to make room at the limit
  of 16 commands. Only a host admin changes it. A new time applies at once to
  the process that runs. Agents set it with `solus_mcp_server_update`
  (`server: { idle_stop }`, alone). A server at an address has no process on
  the host, so it takes no stop time.
- **Reading.** The command wraps as plain text. Quotes keep paths with
  spaces together as one argument. The folder and the number of variable
  names follow the command. The pencil opens the editor.
- **Editing.** The command is one field of plain text. Plain text does not look
  like a suggestion. The folder and the variable names are chips in the field,
  and each chip opens a popover. Cancel (✕) and Save (✓) are icons. Save stops
  the running command, and the next use starts the new command. The only text
  below the field is an error, or a note when a save removes saved values.
- **Tools.** Each row shows the name and a switch. The description is in the
  tooltip of the name. The access label shows only when the tools have different
  access. Search is an icon until the person opens it. Turn all off and Turn all
  on are in the server menu.

## A second account

One server record has one account for each person. To use a second account of
a server, the person adds the server again from the catalog: a catalog entry
that is connected shows its check and **Add**.

Every add from the catalog (Connect of a new server, and **Add**) and of an
address typed in the search field starts with **Name**: the server's name (the
catalog's, or the address's host), then a field for the words that tell it
apart, such as the account. The server keeps that name and its tool prefix
before the words: `Gmail ashton1994` and `gmail-ashton1994__search_threads`
(`serverName`, `serverSlug`). The prefix is the one the first server at that
address has, else the one the name makes. With no words, the server is
`Gmail` / `gmail__` while that prefix is free, else the first free number
(`Gmail 2`, `gmail-2__`; `defaultServerLabel`). The step shows the tool prefix,
and refuses words whose prefix one of the person's servers has. Each record
has its own sign-in, its own tools that are on, and its own tool prefix. The
Atlassian entry asks how to connect first and has no Name step; the Add server
dialog for an address not in the catalog names the server in its own field.

The agent tells the servers apart by name and by account. Each tool's
description starts with the server's name and, when the person is connected,
the account the server reported: `Gmail ashton1994 (ash@example.com): Search
threads…` (`IntegrationGateway.accountOf`). The account is the person's own,
in their own run. Rename changes the name in the descriptions, never the slug.

The slug is the key of the server everywhere a server crosses a host: the
agent profile entry (`integration:<slug>`) and the account vault ref
(`{ kind: 'mcp', slug, serverUrl }`, key `mcp:<slug>`). A host applies a
profile entry to its own record with the same slug, never to a record at the
same address. Two servers at one address are two records, two credentials,
and two accounts. One record can serve more than one project
(`project-mcp-servers.md`). One OAuth client still serves every record at one address;
each sign-in is its own grant.

Earlier hosts had "Add another account" on one record (several accounts under
one integration, chosen with a `solus_account` tool input). The migration
`0027_integration_one_account` keeps the first account of each person and
removes the others. A person adds the server again to use those accounts.

## Mobile

For an installed command, the agent profile shows the command as plain text,
the process state, and the available Start, Start again, Stop, Cancel, and
Test again buttons. A host administrator can change the idle timeout
from the Stop when idle menu.

Mobile has no MCP add dialog and no card for an unlisted server. Its agent
profile field "Add an MCP server" uses the same reader. It takes an address or
pasted JSON. For a command, it tells the person to add it on the MCP page of
the desktop or web app.
