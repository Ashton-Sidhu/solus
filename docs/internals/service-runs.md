# Service runs

An outside service starts and continues sessions of a person through Solus Cloud. The run crosses three components: the service, Solus Cloud, and a host. The [guide for a service](../api/outside-services.md) has the operations. This page has the decisions that the components share.

## The token says only who calls

The token of a service names one installation. It does not carry the access. Each operation of Solus Cloud reads in its query if the installation is live, if the sponsor is still a member, and if the service still exists. A revoke thus stops a token that is not expired. No host and no Solus API accepts this token: a host gets a signed token for each run, and it checks the sponsor, the policy, and the agent sign-in itself.

## An installation has the access of its sponsor

An installation has no list of projects and no list of hosts. It can use what the sponsor can see and reach, and no more. A run without a host ID goes only to the cloud machines of the organization and to the machines of the installation, because these are shared compute under the policy of the organization.

A personal host has the files, the signed-in agents, and the credentials of its owner. A host ID is not a secret: the console, the run records, and the administrators see it. So one boolean, `allowPersonalHosts`, stays on the installation. A personal host takes a run only when the run names it, the host is the sponsor's own computer, and the sponsor set this boolean. Solus Cloud checks it at the start of a run and again at each claim.

## Solus Cloud keeps the last state, not a log

Solus Cloud keeps the last full state of a run. There is no event log and no event stream. Each change of status writes the full state in `service_callback` in the same transaction, and Solus Cloud sends it with a signature until the service takes it. A callback that comes late or two times is safe, because each one has the full state and a sequence.

The host keeps no report log. Each change of a run makes its report version larger, and the host sends the current state of the run with that version until Solus Cloud takes it. Solus Cloud ignores a version that is not newer. A host that was offline thus sends one report, not the history.

## The host polls; the database knows which hosts are connected

The `service_run` table is the queue. There is no open connection from Solus Cloud to a host. A registered host calls `claimRuns` on a timer while it can take runs or has open runs, and again at once after a run ends. The answer has `pollAfterSeconds`, which Solus Cloud chooses: 5 seconds for a host that can get runs now (a cloud machine of an organization with a live installation, a service machine, or a personal host whose owner sponsors an installation with `allowPersonalHosts`), and 60 seconds for each other host. A failed claim backs off from 2 to 60 seconds.

Each claim writes `host.last_claim_at`. A host is connected when this time is newer than 3 times its poll interval. Placement, the sweep, and the start of a run read this column, so each instance of Solus Cloud gives the same answer. One rule in `host-polls.ts` gives the interval and the connected check.

A run thus starts up to one poll interval after Solus Cloud makes it. A cancel reaches the host in the `stop` list of its next claim, or in the answer to its next report.

## A host starts no work before the acceptance

A host claims a run, and then reports `starting`. Solus Cloud accepts the run with that report and then removes its sealed input. The host starts the agent only after the acceptance. Two hosts thus never do the same run, and the input is not kept after the work started.

## Two kinds of run, one path on the host

A host has two kinds of run. A service run comes from Solus Cloud through a claim, and the agent works as the sponsor. A person run comes from `POST /v1/runs` of the host's own Solus API, and the agent works as the caller. `RunOrigin` in `hosted-run.ts` says which kind a run is. Both kinds go through `RunHost` (`run-host.ts`: capacity, the session start or continuation, the folder, and the follow of the exchange) and `HostedRun`. Only the source and the report are different: `ServiceRuns` claims and reports to Solus Cloud, and `PersonRuns` (`person-runs.ts`) takes the request and writes the run in the host database.

On the host, a run of each kind is its exchange: a row in `run_exchanges` with the run ID as its exchange ID, made when the host claims the run or takes the request, before the turn starts. The status of the run comes from the state of the exchange (`run-state.ts`). The `run` field of the exchange payload has only the facts that an exchange does not have: for a service run the claim number, the report version and the version that Solus Cloud took, and the trace IDs; for a person run the idempotency key, the request hash, the external ID, and the values that the caller asked for; for each run its end time, its error, and its structured output. The sender key says who started the run: `service:<installation ID>`, or `run:<owner key>` for a person. Both are watched senders, so `HostedRun` gets the turn updates and no parent session gets a report. After a restart, the exchange recovery settles each open exchange, and `RunHost.recover` ends each run that has no end with `host_restarted`. A run that ended, and that Solus Cloud took the last report of, is disposed, so the host deletes it 30 days after it settled.

The session facts of a run are in `service_session`: the installation and service name, or the owner key and external ID, the standing instructions, the checkouts, the repositories, and the person turns. They are not on the session record, because the first turn reads them before the session record exists, they change after the start, and the session record goes to each client and to the mirror. `readServiceSession` reads only rows that have an installation, so a person session never gets the rules of a service session, such as the service starter and the answer to input requests. The prompt of a person run has no service sender, so the transcript shows it as the caller's own prompt.

A person run takes the caller's own access: no sponsor, no installation, and no `allowPersonalHosts`. Its `admitPerson` applies the caller's seat, the policy of their organization, and the same tool, MCP address, secret, and time limits as a service run. The Solus API of an organization has no host to run on, so the routes are not mounted there.

## One check of a public address

A service gives addresses: its callback and its MCP servers. Solus Cloud and the host connect to them, so both must refuse an address on a private network. The one check is in `packages/contracts/src/public-address.ts`, and Solus Cloud imports it through the linked contracts package.
