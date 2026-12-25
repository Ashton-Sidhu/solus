# Add a folder or a Git repository

One dialog adds code in each place: **Open project** (⌘⇧O), **Add a folder** in a
project, and the folders of a session. Type in its one field:

- a folder name or a path, to use a folder that is on the host;
- a Git URL from any Git host, or `owner/name` for GitHub, to clone a repository.
  You can also paste the link of a GitHub pull request, issue, or commit: Solus
  clones the repository of that page;
- part of a repository name, to find one of your GitHub repositories.

With an empty field, the list shows your recent folders, your newest GitHub
repositories, and then each folder in the projects folder of the host.

When a repository is already on the host, Solus uses that folder and clones
nothing. For a clone, the bottom of the dialog shows the folder and the protocol.
Select them to change them.

**Browse folders…** (⌘O) opens the folder picker. Its side bar has **From Git**,
with **GitHub** and **Git URL**. You can also paste a Git URL in the filter of the
picker.

**New folder** (⌥N) makes an "untitled folder" in the list and selects its name.
Type a name and push Enter, or push Esc to keep the first name. F2 changes the
name of the selected folder in the same way.

In a project that exists, or in a session, a repository clones at once, and the
folder is added when the clone finishes. You can close the dialog during a clone.

## Choose a project on a phone or tablet

Open **Choose project** from a draft. **Your projects** shows pinned projects
first, then the projects and folders you used most recently. The picker omits
folders that belong to a project. If two hosts have the same Git
repository, you see one entry. Solus uses the selected host when possible
and shows the host name when it must use another host.

Select **No project** to keep the current folder and clear the project.
Select **Switch to chat** to leave the folder. Use **Open project** to browse
folders or clone a repository.

## When the folder of a project is missing

A project stays in Solus when its folder is not on the disk, for example because
a drive is not connected. The **Projects** page shows "Folder not found", and the
pickers do not offer the project. When the folder is back, the project works
again, and its members keep their access.

To remove the project, delete it on the **Projects** page. On a phone, open
**Settings → Projects**.

## Make a new project

Select **New project** on the Projects page, in the project picker, or in **Open
project** (⌥N). The dialog has the same field and the same list.

1. Push Enter or click to choose a folder or a repository. Do it again to remove
   it. Backspace in the empty field removes the last one. To make a folder, type
   its name and select **New folder**.
2. The bottom of the dialog shows the name and the icon that the folders give.
   Select them to change them. If you are in an organization, select who can use
   the project. It starts with **Only you**.
3. Push ⌘Enter, or select **Create project**.

The dialog closes at once. Repositories that are not on the host clone after that,
into the projects folder of the host. The project page and the input bar show
"Cloning…" until they finish. A folder can be in one project only.

On a phone, **Add folder** in a project gives the same sources: a local folder, a
Git URL, or a GitHub repository.

## Clone protocol and destination

Git runs on the host that will hold the project. When Solus selects HTTPS automatically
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
it runs. Existing projects stay in their current folders.
