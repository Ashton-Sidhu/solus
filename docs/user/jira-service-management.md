# Jira Service Management comments

Open a Jira Service Management issue from a task source in Solus. Choose
**Internal note** for the service team or **Reply to customer** for a comment the
customer can see. Solus labels existing internal notes when Jira supplies
their visibility.

When you reopen the same issue on the same host during an app session, Solus
restores your comment text and selected audience. A failed post keeps both
for retry. A successful post clears the text and resets the audience.

Solus sends service desk comments as plain text through the Jira Service
Management request API. Use Jira Service Management to add attachments to these
comments. Regular Jira issues use the Jira issue comment API and keep Markdown
formatting. Solus enables posting after it identifies the Jira project type.

The host uses the acting person's Atlassian connection. Classic API tokens go
to the site, while scoped API tokens and OAuth use the Atlassian gateway.
The connection needs permission to add comments. Jira Service Management
reserves internal notes for agents with the necessary access.

For OAuth, enable Jira Service Management in the Atlassian app registration
and grant the `write:servicedesk-request` scope. Reconnect older OAuth grants
to add this scope. Scoped API tokens need the Jira Service Management
comment scopes. See the [create request comment API](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-request/#api-rest-servicedeskapi-request-issueidorkey-comment-post).
