# Account quota

Open **Settings → Usage** to see the accounts on hosts where you can read usage. The host and provider filters limit this list. The state filter keeps all the limits for each matching account. Use **Left** or **Used** to change how Solus displays percentages. On mobile, tap an account for details. The composer shows the provider on the session host.

Each row names the host that supplied the reading. Solus uses the newest current reading for an identified account. Other hosts that report the same account appear beside the reporting host. The default view masks email addresses. Select a masked address to reveal it. On mobile, do this in the account details.

Solus counts each full email address once per provider. It ignores case and spaces at the ends. Matching masked addresses, percentages and reset times do not identify an account. A host or profile name identifies the source of a reading only.

For Claude Max and Pro, the personal quota follows the login across hosts. Older hosts can include an organization with this reading. Solus ignores it for personal plans. For a workspace plan, the host can send a hash of the Claude organization UUID. Solus matches workspace readings only when both the login and workspace match.

If one login has several workspaces, each has its own limits under the same account. When a host cannot identify the workspace, its reading stays separate. This can happen with Codex team logins. If several current readings could use the same quota, Solus leaves the unidentified readings out of the pool. Filter by host to see a single source. Logins without a full email address stay separate.

## Read a limit

A session can have 70% left while its weekly limit blocks use. The row shows both balances and both reset times. If several limits block use, the last reset determines when they all clear. An unknown reset stays unknown. Check each Antigravity model group separately. A Fable limit only applies to Fable.

**Last reported** marks a reading from a disconnected host, a failed refresh, a limit past its reset, or a sample older than two five-minute refresh periods. Use **Refresh** to check again. Solus marks missing limits as unknown when other accounts show that the provider reports both session and weekly limits.

Open **Quota and pace** or **Pooled quota and pace** to see the existing charts. They omit stale and incomplete balances. They use plan weights when all capacities are known. A weekly block reduces usable session quota to zero in the chart. The account row keeps the original session balance.
