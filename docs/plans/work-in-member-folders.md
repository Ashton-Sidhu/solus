# Work in the folder of another member

Status: decisions 1 to 9 are built (2026-12-03). §6 is not built.

Related: `plans/004-shared-host-collaboration.md`, `plans/011-cloud-coding-primitives.md`,
`docs/cloud-machines.md`. The member isolation plan was deleted in `9c9b9b632a`;
read it with `git show 9c9b9b632a^:docs/plans/member-isolation.md`.

## 1. Problem

On a host that an organization uses, each member has a **member folder**,
`<projects root>/<member>`. Their clones, chats, and task folders go there.

A member can start a session in the folder of a different member: the host
does not check the working directory of a new session against the member
folder, and `listDirectory` has no member limit. But the folder browser opens
in the member's own folder, and nothing there shows that other member folders
exist. The person must know to go up one level.

## 2. What is true on the disk

| Part | State |
|---|---|
| Linux permissions on a machine that Solus makes | Each member folder and its contents are `<member>:solus-proj`, group-writable, setgid. Member processes run with umask 002 (`solus-cloud/host-worker/src/member-users.ts`). The maintainers decided this on 2026-10-23. |
| Git on a repository that a different user owns | The member `.gitconfig` that Solus writes has `safe.directory` for the projects root. The member isolation plan records the proof: two members commit to one repository. |
| Commit and push identity | A turn commits and pushes as its author (`git/git-identity-manager.ts`). |
| A machine that the organization runs itself | No Linux user for each member. All members run as one user. |

## 3. Vocabulary

| Term | Meaning |
|---|---|
| **member folder** | The folder of one member below the projects root of a host. It is where their new clones, chats, and task folders go. It is a default place, not a boundary. |

Do not say "shared folder" or "team folder". There is no separate kind of
folder.

## 4. Decisions

1. **The folder browser shows the member folders.** For a member of an
   organization, the places of the folder browser get a group **Members**: one
   row for each member folder of a different member. There is no separate flow
   and no shared root. (Maintainer, 2026-12-03.)
2. **A project that a member opens in the folder of a different member stays
   in their project list.** The list of a member shows the projects in their
   own member folder, and the projects that they added from outside it
   (`projectsVisibleTo`). A member who did not open the project does not get
   it. The project picker and the list of the owner do not change.
   (Maintainer, 2026-12-03. The first decision was "does not stay"; the
   maintainer reversed it the same day.)
3. **The host capabilities carry the list.** `HostCapabilities.memberFolders`
   is `{ label, path }[]`, beside `projectsBaseDirectory`, which is the
   caller's own place on the host. The browser reads the capabilities again
   each time it opens. No new method.
4. **Only a member gets the list.** The owner of a host, and the host itself,
   see the member folders in the projects root, which is their Projects place.
   A guest gets nothing.
5. **The label is the folder name.** The host made it from the name of the
   person (`ada-lovelace-k3x9q2`, or the user name on a machine that Solus
   makes). The host keeps no other name of a member.
6. **A member with no projects folder is not in the list.**
7. **The host keeps what each member added.** The host table
   `member_projects` (`user_id`, `path`) has one row for each project that a
   member added from outside their member folder. The `projects` table stays
   the one list of the host. The handler of `trackRecentProject` writes the
   row before the host list changes, because each client reads its list again
   when `projects.changed` arrives. Rules:
   - A member removes such a project: only their row goes. The project stays
     on the host.
   - The project leaves the host list (its owner or the host owner removes it,
     the project is deleted, or its folder is gone): the rows of all members
     go too. A project that is added again later does not come back for a
     member who did not open it again.
8. **Move to project accepts each folder that a new session accepts.** The
   member limit of `replacementFolder` is removed. The other refusals stay:
   Solus data, a chat folder, a task folder, a worktree. (Maintainer,
   2026-12-03.)
9. **Claude, Codex, and Antigravity:** no provider-specific behavior.

## 5. What was built

| File | Change |
|---|---|
| `packages/contracts/src/types.ts` | `HostCapabilities.memberFolders`, `MemberFolderPlace`. |
| `packages/server/src/host/member-users.ts`, `member-folders.ts` | `MemberUsers.all`, `MemberFolders.all`, `otherMemberFolders`. |
| `packages/server/src/workspace.ts` | `memberFoldersFor(principal)`. |
| `packages/server/src/transport/handlers/setup-handlers.ts` | The capability probe adds the list when it is not empty. |
| `packages/client-core/src/host-capabilities.ts` | The field in the tolerant parser. |
| `packages/workspace-ui/src/components/pickers/` | `memberPlacesFor`, and the Members group in `DirectoryPlaces.svelte`. |
| `packages/server/src/db/host-tables.ts`, `drizzle/sqlite/0029_member_projects.sql` | The table `member_projects`. |
| `packages/server/src/project-config/projects-manifest.ts` | `addMemberProject`, `memberProjectPaths`, `removeMemberProject`, and the clean-up of the rows when a project leaves the host list. |
| `packages/server/src/transport/handlers/` | `projectsVisibleTo` reads the rows (`setup-handlers.ts`); `trackRecentProject` writes one (`history-handlers.ts`); `untrackProject` removes one (`project-config-handlers.ts`). |
| `packages/server/src/execution/sessions/session-workspace.ts` | Decision 8. |

Desktop and web share the folder browser, so both have the group. Each row is
a button in the places list, with the keyboard behavior of the other places.

## 6. Not built

- **Mobile.** The mobile folder screen has no places list: it has a path
  field and a folder list with "..". A member reaches a different member folder
  with "..". A Members group there is a change to an upstream screen and needs
  maintainer approval (`apps/mobile/CLAUDE.md`). **Add project** and **Move
  to project** use host calls that decisions 2 and 8 changed, so a folder of
  a different member is accepted there. This was read from the code
  (`apps/mobile/solus-core/features/projects/project-setup.ts` and
  `apps/mobile/src/features/threads/session-workspace.ts`), not run on a device.
- **The credential of a checkout.** `configureDelegatedCheckout` writes a
  credential helper, a user name, and `solus.delegationOwner` into the Git
  configuration of a clone. The GitHub credential chain reads that owner from
  the checkout (`providers/github/credentials.ts`, source `delegated`). When
  member B works in the clone of member A, this source must not give B the
  credential of A. This is not checked yet.
- **The Claude auto mode scope** (`claudeSettingsContext`) is the member's
  own folder.
- A warning when two sessions run in one working tree.
- A Lab run with two members on one cloud machine.
