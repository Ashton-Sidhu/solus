# Manage an organization

Sign in and open **Settings → Solus Cloud → Organization**. If you belong to several organizations, choose the one you want to manage. This choice leaves the current window’s organization unchanged.

Owners and admins can change the organization name, allowed hosts, setup for new cloud hosts, and [who can see turns in Insights](insights.md). They can also manage members and export the audit log in the Solus console. Only an owner can change ownership or delete the organization.

If someone saves a change before you do, review their update and make your change again.

## Check which policy applies

Open **Settings → Policy** and select the host. A device management policy takes precedence over a host policy, which takes precedence over an organization policy. Check **Host assignments** to see which host policy applies.

Owners and admins can edit an organization or host policy. To distribute a policy through device management, download the MDM policy file. Solus Cloud does not save that file.

## Manage outside services

An outside service is software that is not Solus, such as a task tracker, and that can start sessions for a person ([Outside services](../api/outside-services.md)). Select **Services** on the Organization tab, or in the Solus Cloud page of the mobile app, to open the **Services** page of the organization in the Solus console. Solus shows the installations only there.

- A member sees the installations that they made. An owner or an admin sees each installation in the organization.
- An installation has the access of its sponsor (the person for whom it acts) and no more. It uses the cloud machines of the organization and the machines that it made. It uses a personal host of the sponsor only when the sponsor permitted personal hosts and a run names that host.
- **Last runs** shows the last five runs of an installation: the status, the time, and the reason of a failure. It does not show the prompt or the result.
- Only the sponsor changes an installation. The sponsor, an owner, or an admin revokes it. A revoke is final, also for a token that the service has.
- An installation also ends when the sponsor leaves the organization, and when the service is deleted.
- The organization policy says which services a member can install (**Outside services** in the policy editor). An empty list allows no service.

An owner or an admin registers a service on the same page. The console shows the client secret and the signing secret one time. A new client secret stops the old one at once. After a new signing secret, Solus signs with the two secrets for 24 hours.
