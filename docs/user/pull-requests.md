# Pull requests in a project

In **Pull requests**, open **Filters → Project** and select a project.
The list uses the repositories in its member folders, including repositories
inside a container. It lists a repository once when more than one connected
host or folder has a checkout. Repositories on different Git servers remain
separate. Each pull request opens through the Solus host and checkout that
supplied its row.

If a host disconnects, the list can use another connected member checkout of
the same repository. Refresh the list after adding a repository to a container.

Select a project to see its pull requests, or select **All projects** for the
project list across hosts.

When asking an agent to open a pull request, specify the branch if you want to use a different checkout. If the project contains several repositories, start the session in the checkout you want.

## Open a GitHub pull request from search

On desktop and web, paste a link such as
`https://github.com/owner/repo/pull/42` into the **Pull requests** search
field. The pull request opens immediately. If you type the link, press Enter.
On iOS and Android, paste or type the link, then press **Search**.

Solus uses the selected host. If you did not select a host, Solus prefers
a connected host with a checkout of the repository. It can also open the
link through a connected host without a checkout. If the selected host is
offline, reconnect it and submit the link again.

Text, numbers, and filters such as `label:bug` still search the list.

## Write a pull request description

On desktop or web, open **Settings → Source control → Commit and pull request
writing** and select **Custom instructions**. You can specify a description
format or ask Solus to leave the description empty. When the repository has
a template on the base branch and **Follow pull-request templates** is on,
Solus uses the template. If the writer cannot submit a draft, Solus uses the
template or a summary of changed files.

## View images and videos

To compare screenshots in a pull request description or comment, put their
images on consecutive lines. Solus shows them side by side when space permits
and uses the image descriptions as captions. Put text between images to start
a new group.

In pull requests and issues, select an image in a description or comment to
open it in a viewer. Use the Left and Right arrow keys to see the other images
in the same description or comment. Select the image to see its actual size.
The controls are in a bar below the image. To close the viewer, press Escape or
click beside the image. With the keyboard, move focus to the image and press
Enter. An image inside a link opens the link. On mobile, tap the image.

Select a video to play it in the viewer. Solus shows a video for a `<video>` tag
and for a link to a video file or a GitHub upload that is alone on its line, in
a table cell, or in a list item. Audio files, PDFs, and links to video sites
such as YouTube stay links, as on GitHub.

On desktop and web, text that you can edit, such as an issue description, opens
in the document editor. One click there selects the image. To open the viewer,
double-click the image, or use the **Expand image** button on it. To play a
video from its link, select the link, then select **Play video**.

When you edit text with images, Solus keeps each image in its place, such as a
table cell or a line of text, with its size and link. Other HTML around an
image, such as `<p align="center">`, is not kept.

## Merge, comment, and start an agent

On desktop and web, the pull request page and the docked pull request panel
show one action capsule at the bottom of each view. The capsule has three
parts:

- **Comment** opens the comment composer. From a view other than Activity,
  Solus first opens Activity.
- The middle part shows the next move for the pull request, for example
  **Squash and merge**, **Update branch**, or **Resolve conflicts with
  agent**. A tinted part is a move that you can do. A part with colored text
  and no tint shows a state only, for example **Checks in progress** or
  **Merged**. The caret shows only when its menu has a choice, for example
  another merge method or auto-merge. On a narrow pane, the move shows a short
  label, for example **Merge**.
- **Agent review** opens a menu of reviews that an agent can do. It shows when
  the pull request has a checkout.

A composer opens in the place of the capsule. When you close the composer, the
capsule shows again. A dot on **Comment** or on **Agent review** shows a draft that
you did not send.

Solus saves an unsent top-level comment on this device for the current account
and pull request. Open the comment composer again to continue the draft. A
failed post keeps the draft. A successful post keeps any newer text that you
entered while the post was in progress. On mobile, use **Add comment** to
continue the draft.

The header shows the view tabs and one pill with the pull request number,
**Review**, and **⋯**. The **⋯** menu has **Copy link**, **Open on GitHub**,
and **Check out**, which opens an agent session in the checkout of the pull
request.

Review Mode does not show the capsule. It shows the move in its status card
and keeps the comment button in the corner.

## Fix a linked pull request in its session

On desktop and web, the Git section of the project panel shows the pull
requests of the session. When a pull request has conflicts or failing checks,
its row shows **Resolve** or **Fix**. Select it to add the task to the composer
of this session. Solus keeps the text that is already in the composer and adds
the task after it. Read the task, then send it.

The task names the repository, the pull request, and its branches. If the
checkout of the session is on a different branch, the task tells the agent to
switch to the pull request branch first, and to stop if the checkout has
uncommitted changes. If the checkout is of a different repository, the task
tells the agent to work in a separate checkout of that repository.

On mobile, open the pull request, select **Resolve conflicts** or **Address
feedback**, and then select the session.

## Review a pull request with an agent

On desktop and web, select **Agent review** on the pull request page.

- Select a saved review to start it. The menu shows the model and the reasoning
  of each one. If this host cannot run the model, the menu shows the reason.
- Select **Custom review…** to write your own prompt and select a model. **Save
  review** adds the prompt to your saved reviews.
- Select **Edit saved reviews** to open **Settings → Review**.

The review runs in a new session in the worktree of the pull request. The agent
reports what it finds in that session. It is told not to change files and not to
post comments. If a custom review starts with a slash command, Solus sends your
text as it is.

Solus starts with four saved reviews: Full review, Security, Bugs and
regressions, and Test coverage. In **Settings → Review → Saved reviews**, you can
edit, duplicate, move, or delete them, and add your own. Option+Up and
Option+Down move the selected review. Your saved reviews are part of your
personal settings, so you have them on each of your devices.

## Remove a pull request from a session

The icon next to each pull request in the session menu shows its status.

Use **Unlink from session** in the session's pull request menu on desktop or
web, or **Unlink from thread** in the mobile Git sheet. Solus remembers the
removal even when Git still finds the pull request on that branch. The same
pull request can still appear in other sessions that use the checkout.

To show it in the session again, use the link action in the Git menu or link
the pull request by URL. You can still find and review it in **Pull requests**.

## See what a session watches

When a session watches a pull request, the status line at the end of the
conversation shows it, with the subagents and background commands that still
run. On desktop and web, click the line to expand the list below it: open a
pull request or a subagent there, or stop watching a pull request. On mobile,
tap the line to open the background work sheet. Tap a pull request to open it,
or touch and hold it to stop watching.

If the session works toward a goal, Solus pauses the goal while the session
waits, and the goal shows **Waiting for PR**. The goal continues when the pull
request has news, such as a failed check, a review, or a merge. It also
continues when you send a message. A goal that you pause or stop yourself stays
paused until you resume it. Antigravity cannot pause a goal, so its goal ends
with the turn.
