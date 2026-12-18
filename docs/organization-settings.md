# Organization settings

Settings → Solus Cloud → Organization shows the settings of an organization that you are a member of. The page shows only when you are signed in to Solus.

## What each role can do

| Setting | Member | Owner or admin |
| --- | --- | --- |
| Name | Read | Change |
| URL and your role | Read | Read |
| Members | Read the list | Read the list. **Invite people** and **Manage** open the Solus console. |
| Allow cloud hosts, allow personal hosts | Read | Change |
| Default packages and default setup script for new cloud hosts | Read | Change |
| Policy | Open Settings → Policy | Open Settings → Policy |
| Services | Open Settings → Services: your own installations | Open Settings → Services: each installation in the organization |
| Insights visibility: which turns members see in Insights | Read | Change |
| Open Insights | Open Insights in the organization scope | Open Insights in the organization scope |
| Audit log | Not shown | Open the Solus console: read and export |
| Leave organization | Open the Solus console | Open the Solus console |
| Delete organization | Not shown | Owner only: open the Solus console |

Solus Cloud checks the role again for each change. The client hides the controls only to show you what you can do.

An organization admin can read and change everything that an owner can, with two exceptions. Only an owner deletes the organization, and only an owner changes who is an owner. One rule decides this in all of Solus Cloud: `administersOrganization(role)` in code, and `memberOf(subject, organizationId, 'admin')` in a query. On a cloud machine of the organization and in the Solus API, an owner and an admin are host administrators.

Only an owner or an admin reads the audit log. A member does not see it in the Solus console, and its address answers 404. The same rule is on the **Activity** tab of a host in the console. The owner of a personal host also reads the activity of that host.

The Insights visibility is "Members see their own turns" (the default) or "Members also see their teams' turns". See [Who sees which turn in Insights](insights-visibility.md).

When you belong to more than one organization, select the organization at the top of the page. This selection does not change the organization of the window.

## How a change is saved

- A name saves when you leave the field or push Enter.
- A switch saves at once.
- Packages save when you leave the field or push Enter. Separate the package names with spaces or commas.
- The setup script saves when you leave the field.

Each change names the version of the settings that you read (`If-Match`). If another person saved first, Solus tells you that your change was not saved. Make your change again.

## API

The page reads and writes `/v1/organizations/:organizationId` on Solus Cloud (`packages/contracts/src/policy-api.ts`). `GET` is for members. `PATCH` is for owners and admins. The answer has `insightsVisibility`, and `administers`, which is true for an owner or an admin. The statuses are the same as the policy routes: 403 for a person who is not a member, or who is not an owner or an admin, 412 `stale_version` when another person changed the settings first (read them again), and 400 with the reason. Desktop sends the requests from the main process. Web sends them with the page's sign-in.

## Settings → Policy

The Policy page has three parts, from top to bottom:

1. **On this host.** Each policy that applies on the selected host, in the order it wins: the MDM policy, then the host policy of each organization, then its organization policy. Each policy shows its rules in words. When no policy applies, the page says that you choose every setting.
2. **Organization policies.** Only when you are signed in. The organization policy and each host policy, with their rules. An owner or an admin pushes **Edit** to change one; a member pushes **View JSON** to read it. **Host assignments** shows the host policy that each host follows.
3. **MDM policy file.** Write a policy and download it for an MDM tool. Nothing here is saved to Solus Cloud.

When you edit a policy, the editor opens on its rules. **Add rule** adds a common rule (for example the highest permission mode, the allowed agents, or remote access), and each rule has a choice and a remove button. Each change writes the JSON. **Show JSON** opens the JSON for the rules that have no building block, such as model lists and instructions. An organization policy offers no host settings.

**Outside services** in the same editor says which services a member can install: each service, or only the services whose ids you write. An empty list allows no service. Solus Cloud reads it at the installation, and a host reads it before a run of a service.

## Settings → Services

This page shows the outside services that work in an organization: software that is not Solus and that can start sessions for a person ([Outside services](api/README.md#outside-services)). It is in the Solus Cloud group on desktop and web, and below the account in the settings of the mobile app.

- A member sees the installations that they made. An owner or an admin sees each installation in the organization.
- Each installation shows its service, its sponsor (the person for whom it acts), its projects, its hosts, its highest permission mode, its limits, and if it can read the trace. The name of a project or a host that you cannot see is not shown.
- **Last runs** shows the last five runs of an installation: the status, the time, and the reason of a failure. It does not show the prompt or the result.
- Only the sponsor changes an installation. **Limits** changes the limits, the highest permission mode, and the trace. **Projects and hosts** opens the installation page in the Solus console, because the choice is the same as at the installation.
- The sponsor, an owner, or an admin revokes an installation. The service can then do nothing more for the person, also with a token that it has. A revoke is final: install the service again to use it again.
- An installation also ends when the sponsor leaves the organization, and when the service is deleted.

An owner or an admin registers a service on the **Services** page of the organization in the Solus console. The console shows the client secret and the signing secret one time. A new client secret stops the old one at once. After a new signing secret, Solus signs with the two secrets for 24 hours.

## Settings sidebar order

The settings sidebar uses the group order of T3 Code:

1. Preferences, with no heading: General, Appearance, Chat, Notifications, Keybindings, Voice.
2. Agents: Providers, Sessions, Agent profile, Tools, MCP, Skills, Devices.
3. Code: Source Control, Projects, Tasks, Review companion.
4. Connections: Hosts, Sharing & access, Solus Cloud (tabs: Account, Cloud hosts, Organization, Policy, Services), Integrations, Vault, Webhooks.
5. More, with no heading: Host, Telemetry, Experimental.

Settings has no sign-in control in its sidebar. Sign in from the account footer of the session sidebar.
