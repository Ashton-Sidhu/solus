# Clone a GitHub project

In **Open project**, select a GitHub repository or paste its clone URL. Git runs
on the host that will hold the project. When Solus selects HTTPS automatically
for a GitHub.com repository, it starts with HTTPS. If Git reports that HTTPS
credentials are missing or rejected, Solus tries SSH once with the host's SSH
configuration. A successful SSH clone keeps an SSH URL as the `origin`, so later
fetches and pushes use SSH.

If both attempts fail, the clone error lists the HTTPS error first and the SSH
error second. Errors such as a missing repository or a network failure end the
HTTPS clone after one attempt.

To use one protocol for a host-owner clone, select it in **Open project**. An
automatic host request with an SSH URL still starts with SSH. On a shared host,
member clones use HTTPS with the member's connection. A clone with a delegated
credential stays on HTTPS.

To change where new projects and clones go, open **Settings → General → Projects
folder**. You can also ask a Solus agent to change the folder on the host where
it runs. The agent can read `host.projectsBaseDirectory` with
`solus_config_read` and set it with `solus_config_update`. An empty string
restores the host default. Existing projects stay in their current folders.
