# Atlassian through the Atlassian CLI

Solus connects an agent to Atlassian in two ways. This page is about the
second one. The design and its decisions are in
[plans/atlassian-cli-server.md](plans/atlassian-cli-server.md).

| Connection method | What it is | When to use it |
| --- | --- | --- |
| Rovo MCP server | Atlassian's own MCP server. The sign-in returns to a callback on your machine. | Your organization permits it. |
| Atlassian CLI | Solus installs Atlassian's Teamwork Graph CLI on the host and gives agents an MCP server that runs it. You sign in with a code. | Your organization does not permit the callback, or you prefer the CLI. |

You can connect one method or both.

## Set up

1. Open Settings → Data connections and choose Atlassian.
2. Choose **Atlassian CLI**.
3. **Install.** Solus downloads the CLI for the host's platform from Atlassian
   and compares its checksum with the one that Atlassian publishes. You install
   nothing by hand. The download is about 107 MB, once for the host.
4. **Sign in.** Solus opens Atlassian in your browser. Approve the sign-in
   there. You type no code: the link carries it. Solus shows the code in small
   text, so you can see that the request on the page is yours. The request is
   good for five minutes; "New code" starts another.
5. **Choose site.** If your account has more than one site, choose the one
   that agents use by default.
6. **Choose tools.** Turn off a tool that agents must not use.

The setup belongs to the host. If you close the dialog, the download
continues, and each of your devices shows the same step.

### Sign in with an API token

Use this when the browser sign-in is not possible. Choose "Use an API token
instead", create a token at Atlassian, and give Solus the token, your email,
and your site. Solus keeps the token in its vault on the host.

## The tools

An agent gets three tools:

| Tool | What it does | Approval |
| --- | --- | --- |
| `atlassian_help` | Finds a command of the CLI, or describes one in full | None |
| `atlassian_read` | Runs a command that only reads | None |
| `atlassian_write` | Runs a command that changes data | Asks you each time |

An agent cannot run the CLI's sign-in or update commands, cannot choose
another account, and cannot give the CLI a file of the host.

## Sites

Agents use your default site. A call can name another of your sites. To change
the default, open the server in Settings → Data connections and choose "Change site". You
do not sign in again.

## Rovo commands

Some CLI commands use Rovo credits of your organization: cross-product
context, collaborators, and Rovo search. They are off by default. Turn on
"Rovo commands" for the server to let agents use them.

## Updates

Solus keeps the CLI up to date by itself. Each day the host checks which
version it must have, downloads a newer one beside the one in use, compares
its checksum, and then changes to it. Nothing stops during an update, and you
do not sign in again. The server's row shows the version in use and an update
that is on its way.

Atlassian can refuse a CLI that is too old. When that occurs, Solus installs
the newer version at once and tells the agent to try again in a minute.

## Sign out

"Sign out" revokes the CLI's token at Atlassian and removes the sign-in from
the host.

## Limits

- **One host.** A browser sign-in is for the host where you made it. Sign in
  again on each other host. An API token has the same limit.
- **No files.** A command that reads or writes a file on the host is refused.
  A write with a long body in a file is not possible yet.
- **Platforms.** macOS, Linux, and Windows, on arm64 and x64.
- **Telemetry.** Solus runs the CLI with its usage analytics off.
