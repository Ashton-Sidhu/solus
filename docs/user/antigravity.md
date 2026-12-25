# Google Antigravity

Solus runs Google Antigravity as an agent, next to Claude Code and Codex. Solus starts Google's `agy` CLI on the host.

## Set up Antigravity on a host

1. Open the host's setup, or Settings → Connections → the host.
2. In the agents list, select **Add** next to **Antigravity**. Solus downloads Google's current `agy` release into its own folder and checks its SHA-512 digest. Solus turns off `agy`'s own updater. Updates come through the host's agent updates.
3. Select **Sign in**. Open the Google link on any device, sign in, and paste the code from the Antigravity page into Solus.

If `agy` is already on the host's `PATH`, Solus can use that copy. The Solus copy comes first when both exist.

## Sign in

Choose how to sign in on the Antigravity seat:

- **Google account:** the sign-in above. It works from desktop, web, and mobile, also when the host is remote.
- **Gemini Enterprise:** give your Google Cloud project id and location, then sign in with your work account. After the sign-in, your browser can show a page that cannot load. Copy that page's whole address and paste it into Solus.
- **Gemini API key:** paste a key from Google AI Studio.
- **Vertex AI:** give your Google Cloud project id and location, then paste a Google Cloud API key or the contents of your `application_default_credentials.json`.

Use a personal Google account for interactive development with the Gemini models in your plan. For unattended automations or agent worker pools, use a Gemini API key or Vertex AI. [Google's ACP guidance](https://discuss.ai.google.dev/t/tos-clarification-is-openbot-official-antigravity-acp-server-permitted-under-the-antigravity-terms-of-service/197826/2)

`/login` signs in again the way you last signed in.

On a shared host, each member signs in with their own account in Settings → Providers → Your seats. A member's sign-in stays in their own Antigravity profile on the host. In a conversation, `/login` starts the same sign-in.

## Start a session

Choose Antigravity and a model in the model picker. After the first session, the picker shows the models available to your account. If you continue another person’s session, you use your own Antigravity sign-in.

Open **Settings → Usage** to check your remaining quota. API key and Vertex AI sign-ins show **API billing**. The cost in Insights is an estimate at Google’s API prices and may differ from your subscription bill.

## Limits

- On a Mac, Google Antigravity keeps a Google sign-in in your keychain. Every seat on that Mac uses the last Google account that signed in, and a sign-out in Solus does not remove it from the keychain. **Settings → Usage** shows the quota of a keychain sign-in only for the host's own seat. A member seat shows its quota only when its sign-in is a file in its own profile.
- On mobile, Gemini Enterprise and Vertex AI must be set up once on desktop or web. After that, `/login` on mobile works. Mobile has no seat settings for any provider.
- On a Solus Cloud machine, Settings does not show an Antigravity seat: the account keeps Claude and Codex connections only. On a host where each member is their own OS user, each member has an Antigravity seat folder. The sign-in there is in memory, so a member signs in again after the host restarts. The member's Antigravity sessions are kept on disk, so a session continues after the restart.
