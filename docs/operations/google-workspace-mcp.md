# Operate Solus for Google Workspace

The maintainers set up two clients once, in the Solus Google Cloud project:

1. Follow the [Google Workspace setup guide](../user/google-workspace-mcp.md#set-up-your-own-client) to enable the services. Declare the required scopes under **Google Auth Platform → Data Access**, and submit them for verification.
2. **Web client, for Solus Cloud.** Under **Clients**, create a **Web application** client. Select **Use this client for an AI-powered agent**. Add `https://app.solus.sh/oauth/vault/callback` as an authorized redirect URI. Set its ID and secret on the Solus Cloud Worker as `INTEGRATION_GOOGLE_WORKSPACE_CLIENT_ID` and `INTEGRATION_GOOGLE_WORKSPACE_CLIENT_SECRET`, and in Solus Cloud's `.env.production`. Then deploy, so that the container reads them. Until both are set, Solus Cloud refuses a Google Workspace sign-in.
3. **Desktop client, for the builds.** Create a **Desktop app** client. Select **Use this client for an AI-powered agent**. Set its ID and secret as the GitHub Actions secrets `SOLUS_GOOGLE_WORKSPACE_CLIENT_ID` and `SOLUS_GOOGLE_WORKSPACE_CLIENT_SECRET`. The release workflows put them in the desktop app and the standalone server. For a local build, put them in `.env`.
