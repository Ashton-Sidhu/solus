# Skills

A skill is a folder with a `SKILL.md` file. An agent reads it when the task needs it. Solus installs skills with the skills CLI (`npx skills`) on the selected host.

## Where to add skills

- **Settings → Skills** installs a skill globally on one host, for every agent that the host runs. On a shared host, an organization member installs into their own seats, not the host's home.
- **Settings → Agent profile → Skills** adds a reference to the person's profile. Each host that the profile reaches installs the skill.
- **Mobile → Agent profile** adds a reference, as the agent profile does on desktop and web.

## Sources

The **Add skills** field accepts each of these:

| Input | Example | What the host does |
| --- | --- | --- |
| Search terms | `react` | Searches the skills.sh registry. |
| A GitHub repository | `owner/repo`, `https://github.com/owner/repo` | Makes a shallow clone as the person who asks, then finds each `SKILL.md`. A private repository works when that person's Git credentials on the host can read it, or with a GitHub token (see below). |
| A website | `https://fframes.studio` | Reads `/.well-known/agent-skills/index.json` (then `/.well-known/skills/index.json`). |
| A copied command | `npx skills add https://fframes.studio` | Reads the source in the command. Flags are ignored. |

A GitHub URL of a branch or a folder (`/tree/…`) is refused: the skills CLI installs from the default branch only. A website must use HTTPS on a public name; an IP address, `localhost`, a port, or credentials in the URL are refused.

Search terms are sent 350 ms after typing stops. A source is read 600 ms after typing stops, or at once on Enter.

## Steps

Adding is three steps for every source, shown as a horizontal timeline above one card:

1. **Source.** Search skills.sh, or read a repository or a website. While Git clones, the connector after this step fills to Git's own percentage (`Receiving objects 69%`). A search or a website read shows the spinner and no percentage.
2. **Choose.** The card lists the skills with checkboxes. Search results can come from several repositories. A skill that is already installed from the same source shows the done mark and no checkbox. A search result offers **All from this repo**, which reads its repository.
3. **Install** (Settings) or **Add** (agent profile). The chosen skills install one after another. Each row has a session state mark: waiting, working, done, or failed with its reason. One failure does not stop the others.

The timeline is `TimelineStep` with `layout="row"`: the same markers, title weights, and hairline as the setup card's timeline, left to right. Callouts sit under the card: NOTE for what to paste and when it is done, WARNING when a chosen skill replaces one of the same name from another source, ERROR when a source cannot be read.

Keys: Enter reads the field now, ⌘Enter (Ctrl+Enter) installs the chosen skills, and Escape leaves the add mode. An install keeps running, and keeps its rows, when the person leaves the page.

## Private repositories

When GitHub refuses a clone, the host answers `no-access` and the client offers **Add a token**. The key button in the field row opens a token field in that same row, with **Retry**.

- The token must be a GitHub token (`github_pat_`, `ghp_`, `gho_`, `ghu_`, `ghs_`); other text is refused before any clone.
- The host gives it to Git and to the skills CLI only in the environment, as an HTTP header for `https://github.com/` (`GIT_CONFIG_*`), and as `GH_TOKEN` and `GITHUB_TOKEN`. It is never in a URL, an argument, or a log.
- The token is used for the read and the install of that one source, and is then gone. The host keeps nothing; the client keeps it in memory until the add mode resets.
- The agent profile cannot carry a token: each host installs a profile skill later, on its own, so each host must be able to read the repository itself.

## Progress

The host sends `skills.progressed` events only to the client that made the call.

- **Clone:** Git's own step and percentage, for example `Receiving objects 69%`, on the Source step and its connector.
- **Read:** `Looking for skills…`, or `Reading the skills of <host>…` for a website.
- **Install:** `Installing for Claude Code, Codex…`, then `Loading the new skill…` while the host reloads its commands, on the row that installs now.

The skills CLI downloads a skill from GitHub or a website itself and reports no percentage, so the install shows stages only. A host older than this feature does not send progress; the row shows `Installing…`.

Mobile (**Agent profile**) shows the same progress words on its search row, and adds one skill at a time to the profile.

## Install target

Each skill has the id `<source>@<skill>`, where `<source>` is the name that `skills list` records: `owner/repo`, or the website's host. The host runs `skills add <source> -s <skill>`. A website goes to the CLI as `https://<host>`, because the CLI reads `<host>@<skill>` as a Git address. An id that is not one source and one skill is refused, so a client cannot send a CLI option or a local path.
