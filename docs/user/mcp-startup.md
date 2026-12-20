# MCP startup failures

When Claude or Codex reports a failed MCP startup, open **Settings → Data connectors** on desktop or web. The **Startup issues** section lists the servers that need attention. On mobile, open **Settings → Agent profile**. The count for each host excludes disabled servers. Check the provider and folder before you choose an action.

- **Sign in** starts the provider’s sign-in flow on that host. Complete the steps in the browser. If the provider asks for a code or redirect URL, enter it in Settings.
- **Disable** skips that server in subsequent Solus launches for this provider, seat, and working folder. Solus keeps the choice in the host data directory. The provider configuration files stay unchanged.
- **Enable** lets the provider try the server again at the next launch.

The host keeps startup failures in memory. A successful sign-in or a ready status clears the matching failure. Reports for the same server in the same working folder update one row. A host restart clears the reports and keeps disabled servers. The provider can report a failed server again on the next launch.

Explicit authentication requests and errors from tool calls stay in the conversation. The startup list uses the provider’s structured startup status. It does not copy raw provider errors or credentials into Settings.
