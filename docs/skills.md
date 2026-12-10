# Skills

A skill is a folder with a `SKILL.md` file. An agent reads it when the task needs it. Solus installs skills with the skills CLI (`npx skills`) on the selected host.

## Where to add skills

- **Settings → Skills** installs a skill globally on one host, for every agent that the host runs. On a shared host, an organization member installs into their own seats, not the host's home.
- **Settings → Agent profile → Skills** adds a reference to the person's profile. Each host that the profile reaches installs the skill.
- **Mobile → Agent profile** adds a reference, as the agent profile does on desktop and web.

**Settings → Skills** is on desktop and web. The command palette of both has **Open skills** and **Add skills**. The second one opens the page in the add mode.

## The installed list

**Settings → Skills** shows the installed skills as a plain list on the page: a filter field, then one row for each skill, with its name, its source (`Local` when the skills CLI records no source), and a remove button. **Refresh** and **Add skill** are above the list.

A row opens the skill on the whole page, below the top bar. The list floats on the left, and the reader shows the text of the installed `SKILL.md`, its source, its folder, and its agents. The arrow keys move between the rows, Enter opens a skill, and Escape or the **Installed skills** button goes back to the list with focus on the row. When the page is narrower than 44rem, only the reader shows. The list and the reader are the same parts as in the add mode (`skill-browser/`).

The remove button, in the row and in the reader, asks for confirmation in a popover, which shows the skill's folder and the reason when a removal fails.

The host reads the text with `skillsRead`. The client sends the folder that `skillsList` gave, and the host reads `SKILL.md` only in a folder that its last list for that person has. On a machine with one operating system user for each member, the host reads the file as that user. A file larger than 256 KB is not shown. A link in the text to another file of the skill is plain text, because that file is on the host.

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

## The first screen

The add mode uses the whole page below the top bar. While it is open, the Settings page behind it is hidden (`data-settings-cover`), so Tab cannot reach it. Before the person types, the page shows the search field and the 100 most popular skills of skills.sh, as rows with the full width of the page. Each row has a checkbox, the name, the repository, and the number of installs. The person can choose skills here and install them without a search.

The host reads the list from `https://skills.sh/api/skills/all-time/0`, keeps it in memory for one day, and uses its old copy when a read fails. This address is not part of the public API of skills.sh. With no list, the first screen shows only the search field and a hint about the sources.

## The list and the reader

When the person searches, reads a source, or opens a skill, the page has two parts: a floating list on the left, and the reader of one skill on the right. The reader shows the text of the skill's `SKILL.md`, its source, its installs, and what it needs (`compatibility`), so the person can read a skill before an install. The first skill of a result is open at once.

When the page is narrower than 44rem, it shows one part at a time. A row opens the reader, and a back button in the reader goes to the list.

The host reads the `SKILL.md` (`skillsPreview`):

- **GitHub:** the raw file at the known path or in the usual folders. If it is not there, the host makes a clone without file contents, finds the skill, and keeps the path in memory. The read uses the Git credentials of the person who asks, or the token of this read.
- **Website:** `/.well-known/agent-skills/<name>/SKILL.md`, then `/.well-known/skills/<name>/SKILL.md`.

A file larger than 256 KB or a `SKILL.md` that is a symbolic link is refused. The reader has a state for each result:

| State | What the reader shows |
| --- | --- |
| Loading | The name and the facts of the skill, with a placeholder for the text. |
| Not found | No `SKILL.md` was found in the source. The person can open the source, and can still install. |
| No access | This host cannot read the repository. GitHub gives the same answer for a private repository and for one that was removed. Settings offers **Add a token**. |
| Not reachable | The host could not reach the source, with a button to try again. |
| Older host | A host without the `skillsPreview` capability cannot read a skill, before an install or after it. The reader says to update Solus on that host. Search and install work, and there is no popular list. |

## Steps

Adding is three steps for every source, shown as a horizontal timeline in the top row of the page, between the title and **Close**:

1. **Source.** Choose a popular skill, search skills.sh, or read a repository or a website. While Git clones, the connector after this step fills to Git's own percentage (`Receiving objects 69%`). A search or a website read shows the spinner and no percentage.
2. **Choose.** The list has a checkbox for each skill. Search results can come from several repositories. A skill that is already installed from the same source shows a check mark and no checkbox. The reader of a search result has a link that reads all skills of its repository.
3. **Install** (Settings) or **Add** (agent profile). The chosen skills install one after another. Each row has a session state mark: waiting, working, done, or failed with its reason. One failure does not stop the others, and the reader of a failed skill can try it again.

A floating bar at the bottom of the page shows the number of chosen skills with **Clear** and **Install**, then the progress, then the result with **Add more** and **Done**. It also says how many installed skills of the same name from another source the install replaces; the reader of such a skill says which source.

The timeline is `TimelineStep` with `layout="row"`: the same markers, title weights, and hairline as the setup card's timeline, left to right. On a narrow page, it shows the titles only.

Keys:

| Key | What it does |
| --- | --- |
| ↑ ↓ | Moves between the field and the rows. The reader follows the row. |
| Space | Chooses the skill of the row. |
| Enter | In the field, reads the field now. On a row, opens the skill. |
| ⌘Enter (Ctrl+Enter) | Installs the chosen skills. |
| Escape | Goes back from an opened popular skill to the first screen, with focus on its row. On a narrow page, goes back from each opened skill to the list. In all other places, leaves the add mode. |

An install keeps running, and keeps its rows, when the person leaves the page.

## Private repositories

When GitHub refuses a clone, the host answers `no-access` and the client offers **Add a token**. It opens a token field below the source field, with **Retry**. The key button in the source field opens the same token field.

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

## Mobile

**Agent profile → Add a skill** opens a screen with the search field and the popular skills. The plus button of a row adds the skill to the profile; a check shows a skill that is there. A press on the row opens the **Skill** screen, which shows the `SKILL.md` and an **Add to profile** button, with the same states as the reader on desktop and web. The phone uses the same progress words while it reads a source, and adds one skill at a time.

## Install target

Each skill has the id `<source>@<skill>`, where `<source>` is the name that `skills list` records: `owner/repo`, or the website's host. The host runs `skills add <source> -s <skill>`. A website goes to the CLI as `https://<host>`, because the CLI reads `<host>@<skill>` as a Git address. An id that is not one source and one skill is refused, so a client cannot send a CLI option or a local path.
