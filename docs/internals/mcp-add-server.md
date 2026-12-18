# MCP account identity across hosts

Two accounts can use the same MCP address and OAuth client while requiring different grants and tool permissions. Matching a server by URL when applying an [agent profile](../../packages/contracts/src/agent-profile.ts) could silently select the wrong account. Match the stable integration slug within the person’s records. Renaming the display label must preserve the slug because it also identifies the account in the vault and prefixes the tools agents call.

Resolve references to environment credentials on the host that runs the server. Copying resolved values into a profile would send one host’s secrets to other machines. Keep references separate from literal credentials when [creating the connection](../../packages/server/src/integrations/integration-create.ts).
