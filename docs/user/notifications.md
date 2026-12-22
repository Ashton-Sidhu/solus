# Notifications

Solus tells you when something needs you, and when something that you follow changed. Each notification is about one subject: a session, a pull request, a work, an issue, an automation, or an app. New events on the same subject go to the same notification.

The Inbox is on desktop and web. The phone has alerts for sessions only. See [Mobile delivery](#mobile-delivery).

## The Inbox

Press **Option+Shift+K** (**Alt+Shift+K** on Windows and Linux), or select Notifications in the sidebar. The Inbox shows the newest notifications first. Expand an older date group or choose **Show more** to see more of it. Search covers the whole selected view, including notifications you haven’t loaded. Choose **Unread** to catch up, **Needs you** to see open requests, or **Done** to revisit notifications you put away. You can also filter by kind or source.

The bell and app icon count unread notifications. Opening a notification or marking it read clears it from the count. Unresolved requests stay in **Needs you** until they’re resolved or you select **Done**.

Automation results share one row per automation. A successful run adds one unread notification even when there’s nothing to fix. Expand the notification for the run output and earlier runs. If the run failed and the automation is available, choose **Retry run** to try again. A failed run stays in **Needs you** until a run succeeds or you mark it done.

Your sessions are not in the Inbox. An approval, a question, a plan, a failed run, and a finished run give you an alert only, and the session shows its state in the sidebar. Answer in the session, or on your phone. A session that someone shares with you is in the Inbox. It leaves when you complete or archive it, and it returns when you return it to your list.

Hover over a row or focus it with the keyboard to see its controls. Use the envelope to mark it read or unread, or the checkmark to mark it done. Select the row to see details and more actions. Select it again to collapse it.

## Controls

| Control | What it does |
| --- | --- |
| Open | Opens the subject at the correct place, such as the comment, the revision, the review guide, or the session. |
| Actions | Do the work without leaving the Inbox. See the next table. |
| Done | Removes the notification from the Inbox. A new event returns it. Use **Undo** to bring it back, or open the **Done** tab and select **Return to Inbox**. |
| Mark as read or unread | Changes the read state without opening the notification. |
| Mute | Stops the alerts about this subject. Its notifications still come to the Inbox and still count. Choose **Unmute** in the row menu to get alerts again. |

The actions depend on the subject and on your permissions:

| Notification | Actions |
| --- | --- |
| Review of a work | **Approve**, **Request changes** |
| Mention | **Reply** |
| Assigned issue | **Start a session** |
| Pull request | **Review** opens the diff. The **More** menu can include **Approve**, **Merge**, **Update branch**, **Generate guide** |
| Automation | **Open session** when available, **View automation**, **Run again**, **Pause** or **Resume** |
| App | The buttons of the app, three at most |

Merge asks you to confirm. If an action does not work, the Inbox shows the error.

### Notifications about a pull request

Solus tells you about a pull request when you are its author, its assignee, or a person who is asked to review it.

| Event | Who gets it | Needs you until |
| --- | --- | --- |
| You are assigned | The assignee | You are no longer assigned |
| Your review is requested | The reviewer | The request goes, for example after your review |
| Checks failed | The author | The checks pass, or the branch has a new commit |
| Changes requested | The author | Someone approves, the review is dismissed, or you request a review again |
| Conflict with the base branch | The author | The branch can merge |
| Ready to merge | The author, if they can merge it | It is no longer ready |
| Approved, reviewed, commented | The author | It is an update |
| Merged, closed | All three | It is an update |

When a pull request is merged or closed, all its open requests go.

**An agent comes first.** When a session watches the pull request, its agent gets the news and works on it. The event then appears in the Inbox as an update that says an agent is watching.

**Solus does not check your code host for notifications.** It uses only what it already reads:

- Solus reads a pull request when a session works on its branch, an agent watches it, a task links to it, or a client shows it in a list or on its page. A pull request that Solus does not read gives no event until one of these occurs.
- Reviews and comments come only when an agent watches the pull request, or when you open its page.
- Ready to merge comes only when you or an agent opens the pull request, because the lists do not have this fact.
- The first time that Solus reads a pull request, it tells you nothing about the past. A pull request that is less than one hour old is an exception, because all its events are new.

You get no notification when you merge or close a pull request in Solus, or when you comment on it.

### Notifications from an app

An app that runs on your host can notify you. Solus shows the name and the icon of the app on the row and in the alerts, so you always see which app it is. The app cannot change them.

- New events about the same thing, such as one incident, go to the same notification.
- **Open** opens the app at the correct page.
- A button of the app runs one operation of that app as you. Your click is your approval. If the operation fails, the Inbox shows its error, and the notification stays.
- The app can also resolve a notification, for example when the incident closes.
- An app can make 60 notifications in one hour. Solus does not keep the others.

To stop the notifications of one signal, open the app, select **Manage → Signals**, select **Notify me**, and turn it off. To stop only the alerts, press Mute for one notification, or set the **Apps** group to **Off** for all apps.

### A machine that Solus will delete

When an outside service made a cloud machine, Solus tells the sponsor, the owners and admins of the organization, and each person who has a session on the machine 3 days before it deletes the machine ([Machines that a service makes](cloud-machines.md#machines-that-a-service-makes)). The notification has the date and the names of the open service sessions that you can see; the other sessions are a number ("and 2 other sessions"). **Open** goes to the machine, where **Keep this machine** keeps it. The notification is in **Needs you** until you keep the machine, new work moves the date, or Solus deletes the machine. A new date replaces it. On the phone, the machine page shows the date and the Keep button, but no alert comes, because the phone alerts only about sessions.

### A new client secret of a service

When an administrator of the organization that registered a service makes a new client secret, Solus tells each person who installed the service. Whoever holds the secret can start runs through the installation. **Open** goes to the Organization tab of the settings. Its **Services** row opens the Services page in the Solus console, where you can revoke the installation. The notification is in **Updates**. On the phone, no alert comes.

## Alerts

Solus can alert you about a new notification in three ways:

- **Toast**: a message in Solus.
- **Sound**: the notification sound, when Solus is not in front.
- **System alert**: an alert from your device, when Solus is not in front. In a browser, you must also allow notifications for the Solus site.

Select a toast or a system alert to open its subject. The notification is then read.

Solus does not alert you about:

- the subject that you look at
- a muted subject
- a finished run of a snoozed session
- a notification that came while the client was not connected. It is in the Inbox, except for the notifications of your sessions.

### Alert settings

Open **Settings → Notifications**. These settings are yours, and they apply to all your clients.

**Channels** turns the toast, the sound, and the system alert on or off for all notifications.

**Alerts** has one level for each group:

| Level | Solus is in front | Solus is not in front |
| --- | --- | --- |
| Loud | Toast | Sound and system alert |
| Quiet | Toast | Toast, which you see if you return in time |
| Off | No alert | No alert |

| Group | What it has | First level |
| --- | --- | --- |
| Questions | An agent waits for your approval, your answer, or your decision on a plan | Quiet |
| Session completions | A session finishes successfully | Off |
| Session failures | A session fails | Quiet |
| Reviews | Someone asks for your review, reviews your pull request, or decides on a work that you sent for review | Loud |
| Assigned to you | An issue or a pull request gets you as its assignee | Quiet |
| Your pull requests | Checks fail, the branch conflicts, someone comments, or the pull request is ready to merge, merged, or closed | Quiet |
| Mentions | Someone names you in a comment | Loud |
| Results | A review guide, a review lens, or an automation finishes or fails. Solus will delete a machine that a service made, or a service has a new client secret | Quiet |
| Shared with you | Someone shares a session with you, or removes your access | Quiet |
| Apps | An app sends you a signal | Quiet |

If you had a **Runs** setting, **Session failures** keeps its level. **Session completions** starts at **Off**.

Questions, session completions, and session failures give alerts only. For all other groups, the level changes the alert and the notification still goes to the Inbox.

### A machine that asks to pair

A machine can ask to pair with your host without a code (**Ask it to approve**). Solus tells you on desktop and web:

- A toast shows the machine, its address, and its check code, with **Approve** and **Deny**. The toast stays until the request expires (five minutes).
- When Solus is not in front, you also get the notification sound and a system alert. The **Sound** and **System alert** channels control them. The toast does not have a channel, because the machine waits for your answer.

Select the system alert to open **Settings → Sharing & access** for that host, at **Devices**. The request is marked and has the focus. Approve the machine only if it shows the same check code. If the request is no longer open (it expired, someone answered it, or the machine asked again), Solus tells you.

When the same machine (the same name and address) asks again, its new request replaces the open one. You see one request for each machine, with the code that the machine shows now.

On the phone, the app asks you in a dialog while it is open. **Review** opens the host's settings.

## Keys

These keys operate when the Inbox has the focus. On Windows and Linux, Option is Alt.

| Key | What it does |
| --- | --- |
| Up, Down | Go to the previous or the next notification |
| Enter | Show the notification |
| Option+Enter | Open the subject |
| Option+A | Run the main action |
| Option+D | Done, or return to the Inbox |
| Option+U | Mark as unread or read |
| Option+S | Mute or unmute |
| Escape | Clear the selection, or close the notification |

## Mobile delivery

The phone app has no Inbox and no actions on notifications. It alerts you about your sessions only: an approval, a question, a failed run, and a finished run. Select the alert to open the session.

The phone uses the same settings as desktop and web. **Settings → Notifications** in the app shows the same channels and groups, but only **Questions**, **Session completions**, and **Session failures** change the alerts of the phone. An alert that comes while the app is open is a banner, which the **Toast** channel controls. To get a system alert for failures while Solus is in the background, set **Session failures** to **Loud** and enable system notifications. A session that you muted in the Inbox gives no alert on the phone.

The phone gives these alerts while the app can reach your hosts. On iOS, a linked host can also update a Live Activity while the app is closed. On Android, an ongoing notification shows the work of your agents while the phone is connected.
