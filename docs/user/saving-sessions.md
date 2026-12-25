# Save sessions to Solus Cloud

Solus can keep a copy of each session in Solus Cloud: the prompts, the answers, and the code changes of each turn. With a copy, a session can be read when the computer that ran it is off. Without a copy, each conversation stays on its computer, and you read it only from there.

**Save sessions to Solus Cloud** is on by default. On a personal host, check **Access** and choose **Connected to my account** to allow copies. With **Reachable from my devices**, sessions stay on that host even if you sign in on a client.

## Where to turn it off

Any one of these turns it off. If one of them says off, the copy is off.

| Where | What it covers |
| --- | --- |
| The setting `SESSION_CLOUD_SYNC=false` of the Solus Cloud deployment, set by the operator of a self-hosted Solus Cloud | Every session on every host that uses that Solus Cloud |
| **Settings → Policy**, the rule **Cloud copy of sessions**, set by an organization owner | The work of that organization, on every host |
| An MDM policy on the computer | Every session on that computer, personal work too |

An organization policy stops only the work of that organization. A host that has not yet received the policy of an organization sends nothing of that organization's work.

## Who the copy is for

- **A session on your own computer:** the copy is yours. Only you can read it, and only when you are signed in. The people that you share the session with cannot read it.
- **A session on a cloud machine of your organization:** the copy belongs to the organization. The people who can open the session can read it.

## What Solus Cloud keeps

| | On | Off |
| --- | --- | --- |
| Prompts and answers | Kept | Not kept |
| Tool cards | Kept, with the size of the tool output but not the output | Not kept |
| Code changes of each turn, which can hold code that is not committed | Kept | Not kept |
| The prompt, system prompt, response, and thoughts in Insights | Kept, by the Insights rules | Not kept |
| Insights numbers: model, cost, and times | By the Insights rules | By the Insights rules |
| The session record: title, project folder, branch, repository address, host, status, and times | Kept | Kept for sessions on a cloud machine |
| Whether you completed, archived, or snoozed the session, and the note of a snooze | Kept | Kept for sessions on a cloud machine |
| Who the session is shared with | Kept for sessions on a cloud machine | Kept for sessions on a cloud machine |

Solus writes the title from your first prompt. A session on your own computer sends its session record only with the copy on. It never sends a share list.

So for a session on a cloud machine, with the copy off, the correct statement is "Solus Cloud keeps no conversation of the session", not "nothing from a prompt reaches Solus Cloud".

## How Solus reads your sessions

Where Solus reads a session from depends on the setting and on the kind of computer that ran it.

| The session ran on | On | Off |
| --- | --- | --- |
| **Your own computer** | Listed and read from that computer. When it is off, you see the list and can read your copy, read-only, if you are signed in. You can complete, archive, or snooze a session; the change goes to that computer when it is back. | Read only while that computer is on |
| **A cloud machine of your organization** | Listed from Solus Cloud, also while the machine is stopped. Read from the machine while it is on, else from the copy. | Listed and read only while the machine is on |

Other differences when the copy is off:

- **Search** looks only in the hosts that are on now. If a host does not answer, Solus says that the search is incomplete.
- **Continue on another host** needs the first host to be on when the copy is off. With the copy on, the second host can take the session from Solus Cloud while the first host is off, if your Solus Cloud stores sessions. See [Continue on another host](#continue-on-another-host).
- **A stopped cloud machine** shows its sessions when it starts again.
- **The phone** keeps the last page of each session that it opened, so you can see it before the host answers. It does not get a session from Solus Cloud.

When Solus cannot read a session because its computer is off and there is no copy, it says: "There is no cloud copy of this session. It is stored only on the machine that ran it."

## Continue from a browser or another device

When you sign in on a new browser, you can read your copies there. To continue a session, that browser must reach the computer that ran it. Solus does not give your computer's address to your account until you agree.

1. On the computer, open **Settings → Sharing & access** and turn on **Share this computer's address**. Solus shows the address and who can reach it. The computer needs Tailscale HTTPS or a public address of its own.
2. In the browser, open the session and select **Connect** with the name of the computer.

With a Tailscale address for your own devices only, the browser's device must be on your Tailscale network. With Tailscale Funnel, anyone on the internet can open the address, but they must sign in or pair. Solus shows **Public on the internet** while Funnel is on, with **Turn off Funnel**.

To share an address does not copy sessions, and to copy sessions does not share the address. Turn the switch off to remove the address from your account.

### Continue on a cloud machine

If your organization has a cloud machine, you can continue there while your own computer is off.

1. Open the session and select **Start and continue**. If the machine is on, the button says **Continue**.
2. Solus asks "Move this session to your organization?". Select **Move and start**.
3. Type your next message. You do not have to wait: Solus sends it when the machine is ready.

After the move:

- Your organization owns the session, and its rules apply.
- The session stays private to you until you share it. Its files are on a machine of your organization.
- You cannot move it back. Your own computer keeps the copy that it had. If you send a message there, that turn stays on that computer.

You cannot move a session while it runs, or before Solus Cloud has a copy of it. You cannot start a move from the phone.

## Continue on another host

**Continue on another host** moves a started session to another of your hosts. Its next turn runs there.

- **Where to start it:** on desktop and web, the host icon in the session action bar, the command palette, or the session's context menu. On the phone, the thread header menu, the command palette, or a long press on the session in the list. An agent can also ask for it with a card; the session moves only when you click **Continue**.
- **What moves:** the conversation and the code of each repository of the session, with your edits since the last turn and new files that Git does not ignore. A repository of the project that no turn changed is copied from its remote on the second host. A session that works in the project's own folder, not in a worktree of its own, takes only the files it changed; the host list then says how many other changed files stay on the first host.
- **A session with no project:** its chat folder moves with it. Solus copies the files of the folder as they are when the move starts, and the session continues in a new chat folder with those files. These stay on the first host: files that a `.gitignore` in the folder leaves out, `node_modules`, `.env` files, links, Git repositories inside the folder, and empty folders. If the files are larger than 200 MB, the move fails as it does for code that is too large, and the session stays on the first host.
- **How it moves:** the host the session is on now sends the session to the host you choose. The second host does not need to reach the first one.
- **During a turn:** the session continues there when the turn ends. **Keep here** cancels. A new prompt on the first host before that also cancels.
- **If it fails:** the session stays where it was, and the notice above the composer says why, with **Try again**.
- **After it moves:** the conversation follows the session to the second host. A prompt that you send later on the first host gets the newer turns from the second host first.

## The copy on your own computer

The host also keeps its own copy of each session, which **Continue on another host** uses. To save disk space, it deletes that copy when the session has had no activity for 180 days (about six months). Change the number of days in **Settings → Host → Retention**.

The host deletes a copy only if it can make it again from the transcript that the agent keeps. When you continue such a session, the host makes a new copy first. These copies stay:

- a session with a copy in Solus Cloud
- a session whose agent transcript is gone, or is shorter than the copy
- a session that changed from one agent to another

Agents delete their own transcripts too. Claude Code does so after 30 days, unless you set `cleanupPeriodDays` in its settings. After that, a session whose copy was deleted can no longer be read or continued.

## When you change the setting

- **Off to on:** a host sends the copy of a session at the next change to that session.
- **On to off:** hosts stop sending within about a minute. What Solus Cloud already has stays there. When the copy is off for an organization, Solus does not read that stored copy. You cannot delete the stored copy from Solus yet.
