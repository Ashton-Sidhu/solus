# Service runs

An outside service starts and continues sessions of a person through Solus Cloud. The run crosses three components: the service, Solus Cloud, and a host. The [guide for a service](../api/outside-services.md) has the operations. This page has the decisions that the components share.

## The token says only who calls

The token of a service names one installation. It does not carry the access. Each operation of Solus Cloud reads in its query if the installation is live, if the sponsor is still a member, and if the service still exists. A revoke thus stops a token that is not expired. No host and no Solus API accepts this token: a host gets a signed token for each run, and it checks the sponsor, the policy, and the agent sign-in itself.

## An installation has the access of its sponsor

An installation has no list of projects and no list of hosts. It can use what the sponsor can see and reach, and no more. A run without a host ID goes only to the cloud machines of the organization and to the machines of the installation, because these are shared compute under the policy of the organization.

A personal host has the files, the signed-in agents, and the credentials of its owner. A host ID is not a secret: the console, the run records, and the administrators see it. So one boolean, `allowPersonalHosts`, stays on the installation. A personal host takes a run only when the run names it, the host is the sponsor's own computer, and the sponsor set this boolean. Solus Cloud checks it at the start of a run and again at each claim.

## Solus Cloud keeps the last state, not a log

Solus Cloud keeps the last full state of a run. There is no event log and no event stream. Each change of status writes the full state in `service_callback` in the same transaction, and Solus Cloud sends it with a signature until the service takes it. A callback that comes late or two times is safe, because each one has the full state and a sequence.

The host keeps only its latest unsent report of each run, with a version. It sends this report until Solus Cloud takes it, and Solus Cloud ignores a version that is not newer. A host that was offline thus sends one report, not the history.

## The host polls; the database knows which hosts are connected

The `service_run` table is the queue. There is no open connection from Solus Cloud to a host. A registered host calls `claimRuns` on a timer while it can take runs or has open runs, and again at once after a run ends. The answer has `pollAfterSeconds`, which Solus Cloud chooses: 5 seconds for a host that can get runs now (a cloud machine of an organization with a live installation, a service machine, or a personal host whose owner sponsors an installation with `allowPersonalHosts`), and 60 seconds for each other host. A failed claim backs off from 2 to 60 seconds.

Each claim writes `host.last_claim_at`. A host is connected when this time is newer than 3 times its poll interval. Placement, the sweep, and the start of a run read this column, so each instance of Solus Cloud gives the same answer. One rule in `host-polls.ts` gives the interval and the connected check.

A run thus starts up to one poll interval after Solus Cloud makes it. A cancel reaches the host in the `stop` list of its next claim, or in the answer to its next report.

## A host starts no work before the acceptance

A host claims a run, and then reports `starting`. Solus Cloud accepts the run with that report and then removes its sealed input. The host starts the agent only after the acceptance. Two hosts thus never do the same run, and the input is not kept after the work started.

## Two kinds of run, one path on the host

A host has two kinds of run. A service run comes from Solus Cloud through a claim, and the agent works as the sponsor. A person run comes from `POST /v1/runs` of the host's own Solus API, and the agent works as the caller. `RunOrigin` in `hosted-run.ts` says which kind a run is. Both kinds go through `RunHost` (`run-host.ts`: capacity, the session start or continuation, the folder, and the follow of the exchange) and `HostedRun`. Only the source and the report are different: `ServiceRuns` claims and reports to Solus Cloud, and `PersonRuns` (`person-runs.ts`) takes the request and writes the run in the host database.

The two kinds use the same tables. A person run is a row in `service_run` with `installation_id` NULL and `owner_key` set; its full state is in the `run` column, because no Solus Cloud keeps it. A session of a person run is a row in `service_session` with `installation_id` NULL. `readServiceSession` reads only rows that have an installation, so a person session never gets the rules of a service session, such as the service starter and the answer to input requests. The sender key of a person run starts with `run:`; it is a watched sender, so `HostedRun` gets the turn updates. The prompt has no service sender, so the transcript shows it as the caller's own prompt.

A person run takes the caller's own access: no sponsor, no installation, and no `allowPersonalHosts`. Its `admitPerson` applies the caller's seat, the policy of their organization, and the same tool, MCP address, secret, and time limits as a service run. The Solus API of an organization has no host to run on, so the routes are not mounted there.

## One check of a public address

A service gives addresses: its callback and its MCP servers. Solus Cloud and the host connect to them, so both must refuse an address on a private network. The one check is in `packages/contracts/src/public-address.ts`, and Solus Cloud imports it through the linked contracts package.
