# The host account

The host account is the one answer on a host to "which Solus account is signed in here, and who is it". One store holds it: `hostAccount` in `packages/server/src/host/host-account.ts`. Its state is the contract type `HostAccountState` (`packages/contracts/src/host-account.ts`): `signed-out`, or `signed-in` with the account id and, when known, the name and the email.

## Problem

Before this plan, four places held a part of that answer:

| Place | What it held | Kept after sign-out |
|---|---|---|
| `HostOrganizations.standing.owner` | The owner of the machine enrollment, read with the host key | Yes |
| `hostUser.account` in the host settings | The linked account, written from the standing and from the desktop identity | Yes |
| `Delegations` | The tokens that let the host act for a person | No |
| `LocalClientDoor.presentedGrants` | The grants that the desktop presented in this process | Memory only |

Readers used them at random. A host with no sign-in linked the enrollment owner from the standing, and the session pusher then tried each session and failed with `ORGANIZATION_AUTHORITY_MISSING`.

## Decisions

1. **A held personal delegation is the sign-in.** `Delegations` calls `onHeldChanged` after each change of what it holds, and the host gives `hostAccount.delegationHeld` the user of its `personal` delegation. Only the enrollment owner can get one (`delegationScopesFor`), so a personal host has at most one.
2. **User info never signs in.** `hostAccount.identityKnown` takes the identity that the desktop presents and the standing owner. The store uses the name and the email only when the user id is the account of the held delegation.
3. **One store, one state.** Nothing else keeps the account. `host-user.ts` (`hostUser`, `cloudAccountOf`, `hostKeyOf`, `keyForReader`, `cloudKeyOf`, `cloudUserIdOf`) reads the store. The host settings keep only `hostUser.localId`. The delegation record is on disk, so the state comes back at boot.
4. **Effects subscribe.** `hostAccount.onChanged` has these subscribers:
   - `followHostAccountLinks` (`host-user-rows.ts`): settle the host credentials into the account on sign-in, and remove the host user's account connections on sign-out.
   - One boot subscription: broadcast `host.accountChanged`; on sign-in, resume the session pusher, retry runner delivery, recheck cloud connections, and pull the owner's agent profile; on sign-out, pause the session pusher and forget the owner's GitHub account copy.
5. **The enrollment is a credential, not an identity.** The registration lets the host exchange tokens and names the Solus API. `HostOrganizations.owner()` stays as "who owns this enrollment" for the registrar status and for the requests that ask a client to present a token.
6. **Sign-out follows the client.** Each delegation records the `client_id` of the token that made it. When the desktop is not signed in, at start or after a change (`signed-out`, `signing-in`, `invalid`, or `unavailable`), it calls `signedOut`, and the host forgets the delegations that the desktop gave (`Delegations.forgetClient`). A delegation that another client gave stays, as `.claude/skills/verify-multiplayer/features/sign-out.md` says.
7. **No old keys.** `isHostUserKey` accepts only the current host user key. `host-owner` is only the key when a host has no host user (API mode).
8. **Clients read the same state.** `hostAccountGet` answers the state, and `host.accountChanged` carries each change. Guests do not get the event. On each client the state is the `account` host fact (`packages/client-core/src/host-facts.ts`), and `hostAccountText` gives the one text for it. The Account and sync page shows a Hosts section with a row for each host: desktop and web in `SettingsTabAccount.svelte`, mobile in `HostAccountsSection.tsx` on the Solus account and sync screen. A client's own sign-in stays the first section, because a client signs in and out there.

## Session pusher

The session pusher checks the session's account before it does Git work, so a session without a signed-in account costs no Git call. It still resumes at boot, because a cloud machine has no host account and pushes the sessions of its members with their organization delegations.

## Results

- No sign-in means no cloud work for the host user and no account reads.
- A cloud machine is not changed. It has no enrollment owner and no personal delegation.
- A delegation record from before this plan (version 4) is not read. The person signs in again once.
