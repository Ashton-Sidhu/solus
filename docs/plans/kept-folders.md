# Folders that every host gets

Status: building. Extends `projects.md` (§3 decision 6, §9 "A copy of a host
folder to a different person or host").

## 1. Problem

A shared project names its Git folders by their repository, so each host can
clone them. A folder with no remote is only a path on one host. When a person
shares a project, nothing tells them that such a folder does not go with it.
A teammate on a different host sees "On cloud-1" and has no next step. A person
with no GitHub has no way to make the folder go to other hosts. On a cloud
machine, the R2 backup keeps `/data` for that one machine only
(`solus-cloud/host-worker/README.md`), so a different cloud machine never gets
the folder.

## 2. Vocabulary

- **Kept folder** — a folder of a shared project that Solus Cloud keeps as a
  Git repository. The person sees a folder that Solus keeps. They do not see
  Git. Its repository key is `solus.sh/<organization id>/<kept folder id>`.
  It is a project repository like any other: Set up clones it, and the here
  state counts it.
- **Keep in Solus** — the choice that makes a folder a kept folder.
- **Folder choice** — what Share does with a folder that has no remote: Keep
  in Solus, Publish to GitHub, or Keep on `<host>` only.

## 3. Decisions

1. **Share asks about each folder with no remote.** The Share dialog lists the
   folders. A folder with a remote is ready. A folder with no remote has the
   three folder choices; Keep in Solus is the default. Publish to GitHub always
   shows; with no GitHub credential on the host it fails with "Connect GitHub
   on this host before you publish." Share is done when each folder has a
   choice, and each folder that fails is a separate error. The folder menu has
   the same actions: Keep in Solus (a host folder of a shared project), Publish
   to GitHub (any host folder), and Move to GitHub (a kept folder).
   The Git panel also shows **Publish to GitHub** for a repository with no
   remote. When the user publishes, the host checks the credentials available
   for that checkout, including delegated credentials and the GitHub CLI.
   **Connect GitHub** appears if the host has no credential or GitHub rejects
   it with HTTP 401. Other failures show the publishing error.
2. **Only a shared project has kept folders.** Solus Cloud owns them, next to
   the project (`project_kept_folder`). A person who can change the project
   makes one. A person who can see the project reads and writes it.
3. **Solus Cloud makes the kept folder and adds it to the project in one
   step** (`createKeptFolder`). The host then pushes the files. The request
   needs an idempotency key. The host makes it from its identity, the shared
   project, and the folder path, so a retry gets the same kept folder.
4. **The checkout names its kept folder with the remote `solus`**, URL
   `https://solus.sh/<organization id>/<id>.git`. The URL has no credential,
   and the folder list reads the repository key from it as from any remote.
   Solus fetches and pushes with a token of 15 minutes from Solus Cloud
   (`getKeptFolderAccess`) and never writes the token to disk.
5. **Solus does not keep secrets and build output.** Each checkout of a kept
   folder has the list `KEPT_FOLDER_IGNORE` (`contracts/src/kept-folders.ts`)
   in `.git/info/exclude`. The list is not a file of the person, and it is
   not in the repository. The person's own `.gitignore` still applies.
6. **Solus saves at the end of each turn and gets the newest copy when a
   turn starts.** Set up clones a kept folder that is not on the host; it does
   not update a checkout that is there. Save: commit all changes, fetch, merge, push.
   There is no live sync. When a merge has a conflict, Solus stops the merge,
   keeps the files of this host, does not push, and tells the agent at the
   next turn start. The agent resolves it as it resolves a Git merge.
7. **Life cycle.** When the project is deleted, or the kept folder is removed
   from the project, Solus Cloud deletes the repository after
   `KEPT_FOLDER_GRACE_DAYS` (30). If the folder comes back to the project in
   that time, nothing is deleted. **Move to GitHub** publishes the kept folder
   with its history, puts the GitHub repository in its place in the project,
   and removes the remote `solus`; the kept folder then waits its grace period.
   When an organization is deleted, its kept folders lose their organization
   and project, and the next scheduled purge deletes their repositories at
   once.
8. **Size and cost: open.** No limit and no quota now.
9. **A host with no Git keeps its folders local.** Set up gives the row
   "Install Git to get this folder."
10. **A folder that gets a remote goes into the project by itself.** The host
    already reads the remote of each folder that has no key
    (`ProjectCheckouts`). When a folder gets a key that the project does not
    have, the host adds the repository: to the record of a project of only
    you, and, for a shared project, to Solus Cloud with the delegation of the
    person who made the project (on a personal host, its owner). Settle runs
    after Keep in Solus and Publish to GitHub, and also each hour with the
    shared project read.
11. **Start where the folder is.** A folder that is only on a different host
    has **Start on `<host>`** in its menu. It starts a session in the project
    on that host. The composer picker already opens a project on a ready
    host that has its folders (`projectChoiceStep`).
12. **On a cloud machine, a shared folder is under the projects root.** The
    folder scan says when a folder on a cloud machine is outside the projects
    root, where teammates cannot open it. The add flow of the project page
    then offers **Move to `<projects root>`**, which moves the folder into the
    person's folder there and adds it, or **Add where it is**. The New project
    dialog does not ask yet.

## 4. Not built

- The Move question in the New project dialog.
- Ask the owner of a host folder to publish it.
- Live two-way sync.
- Size limits and quotas.
- Mobile: it has no Projects page (`projects.md` §11).
