# GitHub accounts for each owner or repository

A host can have more than one `gh` login on github.com, for example a personal account and a work account. Each host keeps a choice of login in its settings (`githubAccounts` in `HostConfig`). Set it on the Git page of the host on desktop and web, and on the GitHub page of the host in Source control settings on mobile. Only a host admin can change it. The page shows the section when `gh` holds two or more logins, or when a choice is already set.

## The choice

- **Default account** is the login that Solus asks `gh` for on github.com. With none, Solus uses the active `gh` login.
- **An owner rule** (`acme`) names the login for each repository of that owner.
- **A repository rule** (`acme/site`) names the login for one repository.

For a repository, Solus tries the logins in this order: the repository rule, the owner rule, the default account, then the active `gh` login. When `gh` no longer holds a login, Solus tries the next one. Names are not case-sensitive.

## Which credential Solus uses

Solus reads each credential with `gh auth token --hostname github.com --user <login>`. A login that an owner rule or a repository rule picked comes before the GitHub connection of Solus and before the account connection, because the rule names who acts. A delegated token of a dispatched checkout still comes first, because it acts for the person who owns that checkout. The default account changes only the `gh` credential. It does not come before the GitHub connection of Solus.

The choice applies to pull requests, reviews, checks, reactions, media, publishing a folder, and pull request checkouts. Pull request lists read the repositories of each account in a separate batch, and "authored by me" uses the login of that account.

The choice applies only where `gh` is a credential source for the person: the machine owner, and a person whose credentials are on the host. It does not apply to GitHub Enterprise Server hosts or to a person who uses only their account connection.

## Not in scope

Agents do not get the chosen token. Their own `gh` and `git` keep the credentials of the host. Agents cannot read or change the choice with `solus_config_update`.
