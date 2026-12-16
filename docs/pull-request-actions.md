# Approve and queue a pull request

Open a GitHub pull request. In the header, select **Approve**, then **Confirm approve?**. On a phone or tablet, select **Approve** in the confirmation dialog. Solus sends the review for the displayed commit. If the branch changed, refresh and review the new commit first.

**Approved** means GitHub recorded your approval for this head commit. After a push or dismissal, you can approve again. If you have a review summary or line comments in Solus, **Finish review** opens your draft with **Comment** selected. Choose the verdict before you submit.

The shortcut requires an open pull request from another author, permission to approve, and a complete review result. Solus hides it while the draft loads, when the pull request is a draft, or when GitHub reports a pending review.

In the activity timeline, **Dismissed** means the review no longer counts. If GitHub supplies the previous decision, the timeline shows it next to the reviewer’s name.

## Read the pull request list

The first line shows the title and the number of added and deleted lines. The second line shows the pull request number, repository, status, and time since the last update. Narrow lists hide the author and labels. Open the pull request to see those details.

Each open row shows one status. Failing checks come first, then conflicts with the base branch, requested changes, draft status, a request for your review, running checks, and a required review. The row can also show a merge queue entry, an out-of-date branch, or a blocked merge.

**Ready to merge** means the host reports that the branch can merge, reviews are approved, and checks passed. **Approved** or **Checks passing** alone confirms only that part. On desktop and web, select a checks status or **Ready to merge** to inspect the checks. Open the pull request on any device to see all checks and reviews.

The checks icon includes required and optional checks. A running check keeps the icon from showing a pass. Open the list to see each check’s status icon and the available links to details.

## Sort the pull requests of a session

Open the pull request count on the session row. Select the **Sort pull requests** icon beside the count. On desktop and web, you can also open **Pull Requests** in the session menu or expand the list in the Git panel and select the icon beside **Show less**. Solus remembers the order on this device.

- **Recently updated** is the default. The newest update comes first.
- **Merge readiness** puts approved pull requests with passing checks first, then other non-draft pull requests with passing checks.
- **Blocked on me** puts merge conflicts first, then requested changes, failing checks, and drafts.
- **PR number** sorts from low to high within each repository.

Solus keeps each stack together, with the base first. The highest priority layer sets the position of the stack. For example, a conflict on the last layer moves the full stack up in **Blocked on me**. The sort menu appears only when there are at least two separate pull requests or stacks. Until the host supplies stack and check data, Solus uses the last known status of each link.

## Update a review guide

Open **More pull request actions**. If **Regenerate review guide** shows **Outdated**, select it to update the guide. If you can only open the saved guide, the **Outdated** label appears beside **Open review guide**.

On a phone or tablet, open **Guide** and select **Rewrite guide**.

## Read and publish artifacts

An artifact is a Markdown or HTML page that GitHub shows on a pull request as evidence for reviewers. Open a pull request and select **Artifacts**. The tab shows the artifacts of every author, and it opens the newest one. On desktop and web, each artifact is a pill at the top: select one to read it, and hold the pointer on it to see its format, its author, the time of its last update, and its commit. On a phone or tablet, the tab is a list, and a tap opens an artifact. Solus shows an HTML artifact with no network access, as GitHub does.

**Outdated** (a warning mark on the pill on desktop and web) means the artifact describes an older commit than the head commit of the pull request. Ask the agent to publish it again, or publish the work again.

To publish a work, open the work, open **More actions**, and select **Publish to pull request…**. On a phone or tablet, use **Publish to pull request** on the work in the session. Choose one of the pull requests that are linked to the session of the work, give the artifact a name, and select **Publish**. To publish the same name again adds a version. A slide deck cannot be an artifact.

Everyone who can read the pull request can read its artifacts. You can delete only your own artifacts, and GitHub cannot restore a deleted artifact. Artifacts are a public preview on github.com: if GitHub does not offer them for the repository, Solus shows GitHub's answer.

## Merge queue

When the base branch requires a queue, select **Add to merge queue** as soon as the pull request is ready. GitHub chooses the merge method. If requirements are pending and the repository permits auto-merge, you can turn on auto-merge while you wait.

**Queued (#4)** means the pull request is fourth in the queue. Solus displays **In merge queue** when GitHub has not returned a position. Open the queue menu and select **Remove from queue** to withdraw the pull request. On mobile, the action is below the position in the overview. You need write access to change the queue.

## Load pull requests on mobile

If one host fails, the list shows results from the other hosts and names the
host that failed. Pull down to refresh. If the list fails to load, select
**Try again**. For a GitHub connection error, select **GitHub settings** to
check the connection on that host.
