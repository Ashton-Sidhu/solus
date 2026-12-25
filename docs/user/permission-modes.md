# Permission modes

## Claude Auto

The permission picker on desktop, web, and mobile shows when Claude settings
turn off Auto. The disabled option names the source: the project, your Claude
settings, or your organization's Claude settings. Open the picker again after
you change the setting.

If a session set to Auto starts in Claude's approval mode, the transcript shows
a notice. The session keeps its selected mode. You can select Supervised or
Auto-accept edits to use that mode on the next turn. Solus also applies its
permission policy.

## Codex managed requirements

Your organization can limit Codex modes with `requirements.toml` or device
management. The permission picker on desktop, web, and mobile then disables the
modes that these requirements do not allow.

If a session uses a mode that is not allowed, Codex runs the turn in Supervised.
If Supervised is not allowed either, Codex uses the first allowed mode. The
picker then shows the mode that the session uses. Solus reads the requirements
when it starts Codex and when it refreshes the model list. If your Codex version
cannot report its requirements, the picker offers all modes and Codex applies
its own rules.

## Codex tool approvals

When Codex asks to use a built-in Solus tool, select **Allow once** or **Deny**.
If Codex offers session approval, **Allow for session** applies only to that session.

Select **Always allow in this project** to let Codex use the same tool in other
sessions in the project. This option is available when you start the turn, can
change host settings, and Codex offers persistent approval. The approval belongs
to you on that host. It applies only to the current Codex instance and the
Solus server that provides the tool.

To revoke an approval, select the host in **Settings → Tools** on desktop or web.
On mobile, select the host in **Settings → Agent profile**. Under **Codex tool
approvals**, revoke one approval or all the approvals shown. The change applies
to the next request, including requests in open sessions.

Solus still checks host permissions and asks for each action that needs
confirmation. Project approvals do not apply to third-party tools, forms, or
sign-in requests.
