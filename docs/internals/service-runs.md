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

## A host starts no work before the acceptance

A host claims a run, and then reports `starting`. Solus Cloud accepts the run with that report and then removes its sealed input. The host starts the agent only after the acceptance. Two hosts thus never do the same run, and the input is not kept after the work started.

## One check of a public address

A service gives addresses: its callback and its MCP servers. Solus Cloud and the host connect to them, so both must refuse an address on a private network. The one check is in `packages/contracts/src/public-address.ts`, and Solus Cloud imports it through the linked contracts package.
