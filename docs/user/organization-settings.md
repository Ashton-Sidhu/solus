# Manage an organization

Sign in and open **Settings → Solus Cloud → Organization**. If you belong to several organizations, choose the one you want to manage. This choice leaves the current window’s organization unchanged.

Owners and admins can change the organization name, allowed hosts, setup for new cloud hosts, and [who can see turns in Insights](insights.md). They can also manage members and export the audit log in the Solus console. Only an owner can change ownership or delete the organization.

If someone saves a change before you do, review their update and make your change again.

## Check which policy applies

Open **Settings → Policy** and select the host. A device management policy takes precedence over a host policy, which takes precedence over an organization policy. Check **Host assignments** to see which host policy applies.

Owners and admins can edit an organization or host policy. To distribute a policy through device management, download the MDM policy file. Solus Cloud does not save that file.
