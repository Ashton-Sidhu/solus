# Pull requests in a codebase

In **Pull requests**, open **Filters → Project** and select a codebase.
The list uses the repositories in its member folders, including repositories
inside a container. It lists a repository once when more than one connected
host or folder has a checkout. Repositories on different Git servers remain
separate. Each pull request opens through the Solus host and checkout that
supplied its row.

If a host disconnects, the list can use another connected member checkout of
the same repository. Refresh the list after adding a repository to a container.

Select a project to see its pull requests, or select **All projects** for the
project list across hosts.

An agent can pass a local branch name as `head` to `pull_request_create`. The
branch must be checked out in the session's Git repository. Without `head`,
the tool uses the session's current branch. The result gives the local branch
as `headBranch` and links the pull request to the calling session.
