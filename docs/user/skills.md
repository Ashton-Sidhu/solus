# Install a skill

A skill gives an agent instructions it can use when a task calls for them. Choose where you want the skill available.

- For one host, open **Settings → Skills → Add skill** on desktop or web. On a shared host, the skill is available to your own agents.
- Across hosts, open **Settings → Agent profile → Skills**. On mobile, choose **Agent profile → Add a skill**. Each host that uses the profile needs access to the source.

Search for a skill or enter a GitHub repository such as `owner/repo` or a public HTTPS website. For GitHub, use the repository address. Installation uses the default branch, so links to a branch or subfolder won’t work.

Read the instructions before selecting **Install** or **Add to profile**. You can leave the page while installation finishes. To remove an installed skill, open it in **Settings → Skills** and confirm removal.

## Private repositories

If the host can’t access a private GitHub repository, choose **Add a token** and retry. Solus uses the token for that source only. It isn’t saved with your agent profile. For a profile skill, give each host access to the repository first.
