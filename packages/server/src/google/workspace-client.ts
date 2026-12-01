// Solus for Google Workspace on desktop and standalone server builds: a Google
// "Desktop app" client marked for AI agents, for a sign-in on the host. Like the
// Google connection's client (`client-secret.ts`), its secret is not confidential
// and ships with the binary. Solus Cloud holds a separate Web client for a person
// signed in to Solus. Set both at build time; a development build has neither.
export const GOOGLE_WORKSPACE_CLIENT_ID = process.env.SOLUS_GOOGLE_WORKSPACE_CLIENT_ID ?? ''
export const GOOGLE_WORKSPACE_CLIENT_SECRET = process.env.SOLUS_GOOGLE_WORKSPACE_CLIENT_SECRET ?? ''
