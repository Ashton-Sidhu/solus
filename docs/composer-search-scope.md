# What session searches read

The `@` menu finds files, projects, and MCP resources. The `#` menu finds plans, docs, pull requests,
sessions, issues, automations, and hosts. Find files and Find in files search
the files of a session. This page tells which folders and which host each one
searches.

## The folders of a search

All folders are on the host of the run (the host in the Run on picker). Each
host indexes only its own disk, so a folder of the codebase on a different host
is not searched.

- **A started session:** the working directory, then each session folder that
  the host granted to the agent (`SessionFolder.granted`). These are the
  members of its codebase on the host (or their worktrees in a task folder) and
  its attached folders. A folder that Solus only observed is not searched.
- **A draft with a codebase:** the working directory, then each root of the
  codebase on the run host and the repositories that the host found in those
  roots.
- **Anything else:** the working directory only.

`otherSearchFolders` and `otherSearchFoldersOfRun`
(`packages/workspace-ui/src/lib/search-folders.ts`) give these folders to the
composer, Find files, and Find in files, and `searchFolders`
puts the working directory first.

## `@` files

`searchFiles(query, roots)` searches the file index of each root on the host
and merges the matches by fff's score (`packages/server/src/files/file-search.ts`).

- `roots[0]` is the working directory. Its matches get a 10% boost: about one
  folder level of fff's distance penalty. A better match in another folder
  still comes first.
- A root inside another root is indexed one time, by the outer root. The
  working directory always stays: inside a container root, its matches keep
  their boost and their relative paths.
- A match in the working directory writes a path relative to it. A match in a
  different folder writes its absolute path, and its row shows
  `<folder>/<path in it>` (`FileMatch.label`).

## `@` projects

Type `@` and part of a project name to see up to five other projects on the run
host. This applies to drafts and started sessions. Select a project to insert
a reference to its absolute folder path. The reference adds context to the
prompt. The session keeps its current workspace and file permissions.

## Find files and Find in files

Find files (`FilePickerOverlay`) sends the same folders to `searchFiles`, and
its rows show `label` for a file of another folder. Find in files
(`ProjectSearchOverlay`) sends them as `ProjectContentSearchRequest.roots`. The
host searches the content index of each folder and lists the matches folder by
folder, the working directory first: content matches have no score to merge
by. All folders share one limit of 500 matches. A match of another folder
names it (`ProjectContentMatch.root`), its group shows `<folder>/<path>`, and
the same path in two folders is two files. A folder that is gone adds no
matches. Each requested folder must be in the caller's path scope.

A result of another folder opens the Files pane on that folder
(`openFileInFiles(file, sourceId, folder)`), because the pane shows one
folder. When there is more than one folder, the search box names the codebase.

## `#` references

| Category | Scope |
|---|---|
| Sessions | Every project on the run host: the newest 200 by last activity |
| Plans | Plans of sessions in the folders of the composer |
| Pull requests | Open pull requests of each Git folder of the composer |
| Issues, docs, automations, hosts | Not scoped |

## Pull request references

A pull request of the working directory's repository writes the short link
`[#12 title](pr://ref?number=12)`. A reader opens it in the transcript's own
project.

A pull request of another folder names its repository and that folder:
`[api#12 title](pr://ref?number=12&repo=github.com%2Facme%2Fapi&cwd=%2Fcode%2Fapi)`.
The chip and the `#` row show `api#12`, so two pull requests with the same
number are different. A click opens the review from that folder, and the review
refuses a pull request of a different repository (`expectedRepo`).
`pullRequestReferenceHref` and `parsePullRequestReferenceHref`
(`packages/contracts/src/providers.ts`) are the one encoding. When two folders
hold the same repository, `#` lists its pull requests one time, as the working
directory's.

## Mobile

The mobile `@` menu offers projects from the same run host as the draft or
session. It calls the same `searchFiles(query, roots)` through the
`searchFiles` adapter in `apps/mobile/src/solus/checkout-files.ts`, with the
same folders: a started session's granted folders, or a draft's codebase roots
on its host (`apps/mobile/src/solus/composer-folders.ts`;
`apps/mobile/UPSTREAM.md`, "Composer file search in every folder of the
session").
