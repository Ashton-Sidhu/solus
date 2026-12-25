# Move a session

A person moves the cloud copy of a personal session to an organization and continues it on a cloud machine of that organization. The session stays private until the person shares it (see [Continue on a cloud machine](../../../../docs/user/saving-sessions.md#continue-on-a-cloud-machine)).

## Sub-features

- `move-refused` refuses a move by another member, by a machine that acts for the person, and while the session runs.
- `move-content` moves the record, the transcript, the turn diffs, and the repository, and leaves no personal row.
- `move-continue` runs the next turn on the cloud machine from the same thread, and saves it to the organization.
- `move-private` hides the session from other members, in the cloud and on the machine, until the person shares it.
- `move-old-computer` accepts no push and no row from the computer that ran the session before.

## How to get to it (user POV)

- Desktop and web, on a cloud copy with the computer off: **Start and continue**, then **Move and start**.

## Driving it with the Lab

Preconditions: `DOCTOR OK (cloud mode)`. Set `SOLUS_SESSION_STORAGE=local-git` for `bun lab up --cloud` and for the run.

- Run `bun lab run move-session --cloud`.
- **Proof.** `summary.json` lists `move-session` with 0 failed checks.

## Gotchas

- The Lab registers a running server as the cloud machine. It does not start a managed machine, and it does not show the client's wait for one.
- A cloud machine clones into the folder of the member. The scenario puts a clone there first (`projectsBaseDirectory`), because the machine accepts only https and ssh addresses.
- The mock agent keeps its transcript apart from its thread file. The scenario copies it to the machine, as the import of a real thread does.
- The screens are not covered.
