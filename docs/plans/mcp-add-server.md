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

- **Header.** The name and the process state show one time. The process
  actions (Start, Stop, Test again, Cancel) are icons beside the state. Each
  icon gives its action as a tooltip and as its accessible name. On the
  closed row, a running command shows the green check alone; the word
  "Running" is its tooltip and its accessible name.
- **Stop when not used.** A select below the process state sets when the host
  stops the command if no call uses it: after 5, 10 (the default), or 30
  minutes, after 1 hour, or never (`Integration.idleStop`). A server that keeps
  state between calls, such as a browser or a database connection, needs
  "Never". A command set to never stop is not stopped to make room at the limit
  of 16 commands. Only a host admin changes it. A new time applies at once to
  the process that runs. Agents set it with `update_mcp_server`
  (`server: { idle_stop }`, alone). A server at an address has no process on
  the host, so it takes no stop time.
- **Reading.** The command is in a quiet well. Each word that the host starts
  has a tile, so the person sees how Solus split the line. The folder and the
  number of variable names follow the words. The pencil opens the editor.
- **Editing.** The command is one field of plain text. Plain text does not look
  like a suggestion. The folder and the variable names are chips in the field,
  and each chip opens a popover. Cancel (✕) and Save (✓) are icons. Save stops
  the running command, and the next use starts the new command. The only text
  below the field is an error, or a note when a save removes saved values.
- **Tools.** Each row shows the name and a switch. The description is in the
  tooltip of the name. The access label shows only when the tools have different
  access. Search is an icon until the person opens it. Turn all off and Turn all
  on are in the server menu.

## Mobile

Mobile has no MCP add dialog and no card for an unlisted server. Its agent
profile field "Add an MCP server" uses the same reader. It takes an address or
pasted JSON. For a command, it tells the person to add it on the MCP page of
the desktop or web app.
