# Automatic agent updates

On desktop and web, open **Settings → Hosts**, then open the host’s
**Providers** page. On mobile, open **Settings → Maintenance** and select
the host. Each installed agent shows who updates it.

- **Automatic updates on** or **Automatic updates off** shows the host’s
  effective setting for a Solus-managed installation.
- **Updates through Solus with npm** means you can update the existing npm
  installation from Solus.
- **Updates outside Solus** means the agent uses a separate installer.
  Select **Manage with Solus** to install and select a Solus-managed copy.
  The previous copy stays available. To use it again, open the agent’s menu
  on desktop or web, or select **Use existing installation** on mobile.
- **Updated by Solus Cloud** means Solus Cloud updates the agent as part of
  the host image.

On Windows, if Solus can verify that the selected `codex.exe` belongs to a
global npm installation, select **Update to** to update it in place with npm.
Solus waits for active Codex work to finish before npm replaces the executable.

**Automatically update Solus-managed agents** applies to one host. On mobile,
the switch is in the host’s environment settings. Active turns keep their
current agent version.
