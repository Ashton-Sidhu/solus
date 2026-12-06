# Connect Google Workspace MCP to Solus

Solus lists Google's hosted servers for Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Chat, and Contacts. The Contacts server uses Google's People API.

## How Solus signs in

Google's servers accept only an OAuth client that Google issued and that is marked for AI agents. Solus signs in with its own app, **Solus for Google Workspace**. You do not enter a client. The app is separate from Solus's Google connection, so when you disconnect a Google server, Solus can revoke that grant without ending the Google connection.

- **Signed in to Solus:** Solus Cloud starts the Google sign-in with a Web client. Only Solus Cloud holds that secret. The callback is `https://app.solus.sh/oauth/vault/callback`. Your Solus account keeps the connection and refreshes it.
- **Not signed in to Solus:** the host starts the sign-in with a Desktop app client that ships with the desktop app and the standalone server. Google does not treat a Desktop app secret as confidential. The host keeps the connection.

Solus mobile starts each sign-in on the host. A development build has no Desktop client. On such a build, sign in to Solus or enter your own client.

To use your own Google Cloud project instead, enter your own client in the OAuth client form. Follow **Set up your own client** below. Your own client takes the place of Solus's client on that host. Remove it to use Solus's client again.

## Operate Solus for Google Workspace

The maintainers set up two clients once, in the Solus Google Cloud project:

1. Enable the services with the `gcloud` command below. Declare all the scopes listed below under **Google Auth Platform → Data Access**, and submit them for verification.
2. **Web client, for Solus Cloud.** Under **Clients**, create a **Web application** client. Select **Use this client for an AI-powered agent**. Add `https://app.solus.sh/oauth/vault/callback` as an authorized redirect URI. Set its ID and secret on the Solus Cloud Worker as `INTEGRATION_GOOGLE_WORKSPACE_CLIENT_ID` and `INTEGRATION_GOOGLE_WORKSPACE_CLIENT_SECRET`, and in Solus Cloud's `.env.production`. Then deploy, so that the container reads them. Until both are set, Solus Cloud refuses a Google Workspace sign-in.
3. **Desktop client, for the builds.** Create a **Desktop app** client. Select **Use this client for an AI-powered agent**. Set its ID and secret as the GitHub Actions secrets `SOLUS_GOOGLE_WORKSPACE_CLIENT_ID` and `SOLUS_GOOGLE_WORKSPACE_CLIENT_SECRET`. The release workflows put them in the desktop app and the standalone server. For a local build, put them in `.env`.

## Set up your own client

1. Create a Google Cloud project, or select one for your Workspace agent. In that project, enable the MCP services and the corresponding product APIs for the services you use. In the Cloud console, follow the steps under **Enable the MCP services** and **Enable the standard Google Workspace APIs**. For Chat writes, also configure a Chat app. [Google Workspace MCP setup](https://developers.google.com/workspace/guides/configure-mcp-servers)
2. In **Google Auth Platform**, configure **Branding**, **Audience**, and **Data Access**. Use an **Internal** audience if all users are in your Workspace organization. For an **External** app in testing, add each Google account as a test user. Declare the OAuth scopes for the products you enabled. Your Workspace administrator might also need to allow the OAuth app. [Google OAuth setup](https://developers.google.com/workspace/guides/configure-mcp-servers#set_up_the_oauth_consent_screen)
3. Under **Clients**, create a **Web application** OAuth client. Select **Use this client for an AI-powered agent**. Set the authorized redirect URI to `http://127.0.0.1:51790/callback`. Save the client ID and secret for the Solus OAuth form. You can use the same agent client for each Google MCP server in the project. [Google OAuth client setup](https://developers.google.com/workspace/guides/configure-mcp-servers#configure_your_ai_application)

To enable all nine servers with the Google Cloud CLI, set `PROJECT_ID` to your project ID and run this command.

```sh
gcloud services enable \
  gmailmcp.googleapis.com gmail.googleapis.com \
  calendarmcp.googleapis.com calendar-json.googleapis.com \
  drivemcp.googleapis.com drive.googleapis.com \
  docsmcp.googleapis.com docs.googleapis.com \
  sheetsmcp.googleapis.com sheets.googleapis.com \
  slidesmcp.googleapis.com slides.googleapis.com \
  tasksmcp.googleapis.com \
  chatmcp.googleapis.com chat.googleapis.com \
  people.googleapis.com \
  --project "$PROJECT_ID"
```

Solus asks for `openid` and `email` to label the signed-in account. It requests the following product scopes by default. Each scope below starts with `https://www.googleapis.com/auth/`.

- **Gmail** uses `gmail.modify` and `gmail.settings.basic`. The latter is for filters.
- **Calendar** uses `calendar.readonly` and `calendar.events`.
- **Drive** uses `drive`.
- **Docs, Sheets, and Slides** use `documents`, `spreadsheets`, and `presentations`, respectively.
- **Tasks** uses `tasks`.
- **Chat** uses `chat.messages`, `chat.spaces.readonly`, `chat.memberships.readonly`, `chat.users.readstate`, and `chat.users.spacesettings`.
- **Contacts** uses `contacts.readonly`, `directory.readonly`, and `userinfo.profile`. Directory search requires a Workspace account.

See [Google's scope list](https://developers.google.com/workspace/guides/mcp-elicitation#prerequisites) and the [tool reference](https://developers.google.com/workspace/guides/mcp-server-tools) for scope requirements by tool.

## Switch your connections

Solus uses the Google-hosted servers for these nine services. If you have an old custom connection for one of these services, connect its replacement with a new Google sign-in. The old entry stays in Settings until you remove it.

1. In Solus desktop or web, open **Settings → Data connections → All**. Select the host and the project or codebase scope you want. For each Google product you use, select **Connect**, then sign in. If you use your own client, enter its client ID and secret first. Repeat for each account you want to use. If Solus asks for the redirect URL, copy the full address from the browser back into Solus.
2. Check the tools on the new connection and reapply any tool switches or project exclusions from the old connection. Test a read in a new agent turn. Google may also ask for approval for sensitive operations. Agents use the connected host from desktop, web, and mobile.
3. In **Settings → Data connections → Installed**, remove the old row marked **Built by Solus** for each product you switched. The hosted row shows a `googleapis.com` host. Update any automation or tool policy that names a tool from the old connection.

Google's tool schemas differ from Solus's custom schemas. For example, Google's published tools do not cover granting Drive file access, moving an existing Drive file between folders, creating a task list, or editing saved contacts. Forms, Meet, and Search Console still use the custom Solus connectors. Linked Google Docs import and publish in Works uses its own Google connection. [Google's tool reference](https://developers.google.com/workspace/guides/mcp-server-tools)
