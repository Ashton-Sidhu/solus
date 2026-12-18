# Outside services

An outside service is software that is not Solus and that starts Solus sessions: a task
tracker, a chat tool, a script that runs each night. This page is for the developer of such a
service. The design is in [plan 039](../plans/039-service-runs.md), and the exact shape of each
operation is in the [OpenAPI document of Solus Cloud](api/cloud-openapi.json).

| Word | Meaning |
| --- | --- |
| **Service** | Your software. An owner or an admin of an organization registers it. |
| **Installation** | The consent of one person. It says what the service can do for this person. |
| **Sponsor** | The person who made the installation. The agent works as this person. |
| **Run** | One piece of work that you ask for. A run is one or more turns of a session. |
| **Session** | A Solus conversation with its folder. Many runs can continue one session. |
| **Host** | A computer of the sponsor, or a cloud machine of the organization. The work is there. |

Your service talks only to Solus Cloud. It never talks to a host. The examples use
`https://app.solus.sh`. An organization can have its own Solus Cloud with its own address.

**At this time** only the members of the organization that registered a service can install it.

## A complete example

A support desk gives each ticket to an agent and gets an object back. The second request
continues the same session. Replace the example host ID with a host ID from the installation.

```sh
TOKEN=$(curl -s https://app.solus.sh/api/auth/oauth2/token \
  -u "$SOLUS_CLIENT_ID:$SOLUS_CLIENT_SECRET" \
  -d grant_type=client_credentials \
  -d "resource=urn:solus:installation:$INSTALLATION_ID" | jq -r .access_token)

curl https://app.solus.sh/v1/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ticket-4182-message-1" \
  -d '{
    "hostId": "0123456789abcdef",
    "session": { "externalId": "ticket-4182", "title": "Ticket 4182" },
    "input": { "prompt": "A customer says that the March invoice has the wrong tax. Read the file and find the cause.",
               "attachments": [{ "name": "invoice.csv", "mediaType": "text/csv", "data": "aXRlbSx0YXgKcGVuLDAuMTMK" }] },
    "agent": { "instructions": "You help a support desk. Do not answer the customer.", "onInputRequest": "deny" },
    "output": { "schema": {
      "type": "object",
      "properties": { "cause": { "type": "string" }, "isOurFault": { "type": "boolean" } },
      "required": ["cause", "isOurFault"],
      "additionalProperties": false } },
    "limits": { "maxDurationSeconds": 900 },
    "metadata": { "ticket": "4182" }
  }'

curl https://app.solus.sh/v1/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ticket-4182-message-2" \
  -d '{
    "session": { "externalId": "ticket-4182" },
    "input": { "prompt": "The customer asks if February has the same error." }
  }'
```

The answer is `202` with the [run](#the-run). It comes before the work. Then use one of these:

- [a callback](#the-callback) tells your service that the run ended;
- [the stream](#the-stream) gives each event at once;
- `GET /v1/runs/{runId}` gives the run as it is now.

## Register the service

An owner or an admin opens the organization in the Solus Cloud site, then **Services**. Give:

| Field | Rule |
| --- | --- |
| Name, description | The consent page shows them, with the organization that registered the service. |
| Homepage | `https`. |
| Callback address | Optional. `https`, and the name has only public addresses. |
| Return addresses | The addresses to which the consent page can send the browser back. `https`, or `http` on a loopback host. |

No address can have a user name, a password, or a fragment.

The page shows two secrets one time:

- The **client secret** gets access tokens. One secret is valid at a time. A new one replaces the
  old one at once, and an access token that you have stays valid for its hour.
- The **signing secret** (`whsec_…`) signs callbacks. After a rotation the old one continues for
  24 hours, and each callback has two signatures in that time.

## Get an installation

Send the person to the consent page:

```text
https://app.solus.sh/services/{serviceId}/install?redirect_uri=https%3A%2F%2Fdesk.example.com%2Fsolus&state=9f1c…
```

The person selects the organization, the projects, the hosts, the highest permission mode, the
limits, and if your service can read the trace. They can change or revoke this at any time.

The browser comes back to `redirect_uri` with `installation_id`, `state`, `timestamp`, and
`signature`. **Check all of them before you save the id.** Else a person could give you the
installation of a different person.

1. `state` is the value that you made for this browser session.
2. `timestamp` is not more than 5 minutes old.
3. `signature` has the form of a [callback signature](#verify-a-callback) with the installation id
   as the id and `state` as the body: `{installation_id}.{timestamp}.{state}`.

With no `redirect_uri` the page shows the installation id, and the person can copy it. Use this
for a script with no web page.

## Get an access token

```http
POST /api/auth/oauth2/token
Authorization: Basic <client id>:<client secret>
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&resource=urn:solus:installation:ins_…
```

- The client id is the service id (`svc_…`). `Basic` has the two values in base64.
- One token is for one installation and for one hour. There is no refresh token: ask again.
  Keep the token and use it again until then. The limit is 30 tokens each minute for each service.
- `invalid_target` says that `resource` is absent, is there two times, or is not a live
  installation of your service.
- `scope` in the answer says what the token permits:

| Scope | Permits |
| --- | --- |
| `runs:write` | Start and cancel runs. |
| `runs:read` | Read and list runs, and follow them. |
| `runs:trace` | Read the trace. The sponsor permits this in the installation. |

A revoke, a sponsor who leaves the organization, and the deletion of the service stop a token at
once: the next request answers 401.

## The operations

All paths start with `/v1`.

| Operation | Method and path | Scope | Answer |
| --- | --- | --- | --- |
| `startRun` | `POST /runs` | `runs:write` | 202, the run |
| `getRun` | `GET /runs/{runId}` | `runs:read` | 200, the run |
| `listRuns` | `GET /runs` | `runs:read` | 200, `{ items, nextCursor }`, newest first |
| `cancelRun` | `POST /runs/{runId}/cancel` | `runs:write` | 202, the run |
| `streamRunEvents` | `GET /runs/{runId}/events` | `runs:read` | 200 `text/event-stream`, or 204 |
| `getRunTrace` | `GET /runs/{runId}/trace` | `runs:trace` | 200, the trace |

`listRuns` takes `sessionId`, `externalId`, `status`, `limit`, and `cursor`. Only your service and the
sponsor can use `externalId`: for each other person it is 403 `forbidden`.

`cancelRun` ends a run that no host accepted at once. For each other open run the answer has
`cancelRequested: true`, and the run is `cancelled` when the host stopped the work. You can send
the request again. A run that ended does not change.

The generated TypeScript SDK has each operation
([how to use it](api/README.md#the-typescript-sdks)). It is in the Solus repository and is not a
package on npm. For another language, generate a client from the OpenAPI document.

## Start a run

`startRun` needs an `Idempotency-Key` of 16 to 128 characters. Use one key for each run that you
want, not for each request. The same key with the same body gives the same run, also after its
end, for as long as Solus Cloud has the run. The same key with a different body is 409
`idempotency_conflict`. When a request has no answer, send it again with its key.

Only `input.prompt` is required if the installation permits new machines. Otherwise give a `hostId` or continue an existing session. An unknown field gives 400.

### `session`

| Field | Rule |
| --- | --- |
| `externalId` | Your name for the session, 1 to 256 characters. The first run with a name starts the session, and each later run continues it. Two requests with one new name at the same time give one session and two runs. |
| `id` | The Solus id of a session that this installation started. Continue it. Not together with `externalId` (422). With neither, the run starts a new session. |
| `title` | 1 to 200 characters. Only a new session uses it. |
| `onBusy` | What to do when the session works. `queue` (the default): after the present work. `steer`: give the prompt to the present work. `reject`: refuse the run. |

`steer` joins only a run of your service with the same model, effort, and mode, and with no
environment variables, no MCP servers, and no new `ref` in your new run. Else the run waits in the queue. It
never joins the work of a person. `reject` answers 409 `run_session_busy` when your service has an
open run in the session. When a person uses the session, the run fails with `session_busy`.

When the person archived, deleted, or moved the session, the next run for it fails with
`session_ended` or `session_moved`. The request after that with the same name starts a new session.

### `input`

| Field | Rule |
| --- | --- |
| `prompt` | 1 to 200,000 characters. |
| `attachments` | At most 10 files, `{ name, mediaType, data }`. `data` is base64. `name` has no path. At most 8 MiB together after decoding. |

### `workspace`

Omit `workspace` for a new session without a project. Solus infers the kind from `repository` or `projectId`.
For a single repository, use `"workspace": {"repository": "github.com/acme/web", "ref": "main"}`.
Use either `ref` or `checkouts`. Both require a worktree.

| Field | Rule |
| --- | --- |
| `kind` | `none`: in no project, with no other field. `project`: in each repository of a project. `repository`: in one repository. |
| `projectId` | The project of the installation. Necessary for `project`. |
| `repository` | Such as `git.example.com/desk/billing`. Necessary for `repository`. Two projects of the installation that have it give 409 `project_ambiguous`: then also send `projectId`. |
| `checkouts` | `[{ repository, ref }]`. `ref` is a branch, a tag, a full ref, or a commit. A repository with no entry is at its default branch. In a session that exists, a new `ref` moves the worktree. |
| `isolation` | `worktree` (the default): the session has its own copy of the files. `shared`: it works in the folder of the host, and takes no `checkouts`. |

A new `ref` does not delete work. When the worktree has changes that are not committed, or commits
that are on no branch, the run fails with `workspace_dirty` and the changes stay. A `ref` that is
at the commit of the last run moves nothing.

### `agent`

| Field | Rule |
| --- | --- |
| `provider` | `claude-code`, `codex`, or `antigravity`. It cannot change in a session. |
| `modelId`, `reasoningEffort` | The model and its effort. |
| `permissionMode` | Not above the maximum of the installation, else 403 `outside_installation`. |
| `instructions` | Your standing instructions for the session, at most 32 KiB. A new value replaces the old one from this run on. |
| `onInputRequest` | What to do when the agent asks for a permission or an answer. `wait` (the default): the sponsor answers in Solus, in at most 24 hours. `deny`: refuse, and let the agent continue. `fail`: end the run with `input_requested`. |

The host uses the sponsor's settings for omitted fields in a new session. For a continuation,
it uses the session settings. The run response shows only the agent options that you sent.
The host checks provider availability, sign-in and policy before it starts the agent.

Use `deny` or `fail` when no person watches. A run that waits stays open and counts as an open run.

### `hostId` and `startWithinSeconds`

| Request | What happens |
| --- | --- |
| New session with `hostId` | Solus sends the run to that host if the installation permits it. |
| New session without `hostId` | Solus creates a machine for the session. The installation must permit new machines and have capacity. |
| Continue by `session.id` or an existing `session.externalId` | Solus uses the same host. A different `hostId` gives 409. |

An offline host can claim its runs when it connects. Solus never moves the request to another host.
Set `startWithinSeconds` from 0 to 86,400. The default is 900. Connected hosts get at least 30 seconds.
A host that has claimed the run gets up to two minutes to confirm acceptance after the claim.

A new machine needs a credential for the selected agent. If the host cannot obtain one, the run
fails with `agent_sign_in_required`. The machine can already exist at that point.

A service machine sleeps when it has no work, and a new run wakes it. Solus deletes it 30 days
(the number of days that the sponsor chose) after its last work, or 3 days after its last
session ended or the installation was revoked. The sessions of people on the machine count as
work too. The sponsor, the owners and admins, and each person with a session on the machine get a
notification 3 days before, and can select **Keep this machine** on its page. Deletion destroys the work on the machine that
is not pushed.

### Gemini on a service machine

An owner or administrator opens **Services** in the organization that installed the service.
Under **Gemini on service machines**, select **Add key** and save a dedicated Gemini API key.
Each installation that can create a machine in that organization can use the key.
Commands on the machine can read the key and print it. Limit its permissions and quota.

Send this body to `POST /v1/runs` with the installation token and a new `Idempotency-Key`.

```json
{
  "session": { "externalId": "review-123" },
  "input": { "prompt": "Reply with the word ready." },
  "agent": { "provider": "antigravity", "onInputRequest": "fail" }
}
```

Omit `hostId` to create a machine. Use the same `externalId` to continue on that machine.
To use the sponsor's seat on an existing ordinary host, give its `hostId` on the first run.
Leave the key out of the request. Antigravity does not accept `env` or `output.schema`.

**Replace key** and **Remove** apply when a machine next claims a run. A run that already
has the key can finish. If you remove the key, new Gemini runs on service machines fail with
`agent_sign_in_required`. To invalidate the old key at Google, revoke it there too.
A machine that the sponsor keeps becomes an ordinary host and stops receiving the key.
If the key changes while a run is active, a new `steer` request waits in the queue.
The next turn starts Antigravity with the new key and resumes the same conversation.

### `tools`

`tools.mcpServers` gives the agent the tools of your own MCP servers, for this run only. At most 8
entries of `{ name, url, bearerToken }`.

- `name` starts with a letter and has at most 64 letters, digits, `_`, and `-`. It goes in front of
  the tool names: `desk__reply`.
- `url` is `https` with only public addresses, else 422. Solus follows no redirect.
- `bearerToken` is optional. Solus sends it only to this MCP server. It stays out of the agent environment.

A server that gives no tools in 30 seconds ends the run with `tools_not_available`. The agent does
not start without the tools that you gave.

### `env`

Send a map of names to strings, for example `"env": {"NODE_ENV": "test", "GH_TOKEN": "..."}`.
The host applies it to this run only. Send it again if the next run needs it.
The limit is 32 entries. Each name has up to 128 letters, digits or underscores and cannot
start with a digit. Values have up to 32,768 characters and cannot contain NUL.
Solus reserves provider credentials and variables that control the runtime, such as `PATH`,
`NODE_OPTIONS` and `LD_PRELOAD`. Antigravity cannot take a run environment.

Solus Cloud encrypts waiting input and clears it on acceptance or when the run ends.
**Commands and agents can print these values.** Printed values can appear in transcripts,
events, traces, logs and results. Solus does not scan output to hide them. Use short-lived
credentials with limited permissions. Keep credentials out of prompts and metadata.

### `output.schema`

A JSON Schema of an object. See [A structured result](#a-structured-result).

### `limits` and `metadata`

| Field | Rule |
| --- | --- |
| `limits.maxDurationSeconds` | 60 to the maximum of the installation, which is the default. Time in `waiting_for_input` and `rate_limited` does not count. After this time the run fails with `time_limit`. |
| `metadata` | At most 32 keys of 64 characters, with values of 512 characters. Solus gives it back with the run and with each event, and does not use it. |

### What you can send for a session that exists

Send the prompt, and only what changes. `workspace.kind`, `workspace.projectId`,
`workspace.repository`, `workspace.isolation`, and `hostId` must be
the values of the session when you send them, else 409 `run_session_conflict`.

## The run

```jsonc
{
  "id": "run_…",
  "status": "running",
  "session": { "id": "…", "externalId": "ticket-4182", "created": true },
  "hostId": "…",
  "workspace": { "kind": "none", "projectId": null, "repository": null, "isolation": null },
  "agent": { "provider": "claude-code", "modelId": "…", "reasoningEffort": "high", "permissionMode": "auto" },
  "limits": { "maxDurationSeconds": 900 },
  "metadata": { "ticket": "4182" },
  "createdAt": "…", "startBefore": "…", "startedAt": "…", "endedAt": null,
  "cancelRequested": false,
  "inputRequest": null,
  "result": null,
  "error": null
}
```

| Status | Meaning | End |
| --- | --- | --- |
| `waiting_for_host` | No host has the run yet. | |
| `starting` | A host prepares the folder and the agent. | |
| `queued` | The run waits for other work in the session. | |
| `running` | The agent works. | |
| `waiting_for_input` | The agent asks the sponsor. `inputRequest` has `kind` (`permission`, `question`, `plan`) and `title`. | |
| `rate_limited` | The agent provider refuses more work until a time. The host continues then. | |
| `completed` | `result` has the answer. | yes |
| `failed` | `error` says why. `result` can have the last text. | yes |
| `cancelled` | You, a person, or a revoke stopped it. | yes |
| `expired` | No host took it before `startBefore`. | yes |

An end status never changes.

People also read runs: the sponsor, and the owners and admins of the sponsor's organization. An
admin who is not the sponsor gets null for `metadata`, `session.externalId`, `inputRequest.title`,
`result`, `error.detail`, and the repository of a project that they cannot see. Only your service and
the sponsor can cancel a run. An admin revokes the installation to stop all its runs.

`result.text` is the last reply of the agent, cut at 64 KiB. `result.structured` is the object that
fits `output.schema`, or null. `result.outputs` is a list of `{ kind, title, url }` with the kinds
`pull_request`, `changed_files`, and `document`.

Solus Cloud deletes a run, its events, and its key 30 days after the end.

### Why a run failed

| `error.code` | Meaning | What to do |
| --- | --- | --- |
| `agent_error` | The agent stopped with an error. | Read `detail`. Start a new run. |
| `time_limit` | The run used its time. | Ask for less, or for more time. |
| `output_not_valid` | The agent gave no object that fits the schema. `result.text` has its last reply. | Start a new run, or make the schema simpler. |
| `output_check_timed_out` | The host could not check the object with the schema in 5 seconds. | Make the schema simpler. |
| `output_check_failed` | The host could not start the check of the object. | Start a new run. Tell the sponsor when it occurs again. |
| `input_requested` | The agent asked, and the run has `onInputRequest: "fail"`, or Solus cannot refuse this request. | Let the sponsor answer, or give a higher mode. |
| `input_not_answered` | The sponsor gave no answer in 24 hours. | Ask the sponsor. |
| `tools_not_available` | An MCP server of the run gave no tools. | Repair the server. |
| `workspace_dirty` | A new `ref` would lose work in the worktree. | Continue with no `ref`, or start a new session. |
| `ref_not_found`, `repository_not_available` | The host cannot get this ref or this repository. | Check the name and the access of the sponsor. |
| `session_busy` | A person uses the session, and the run has `onBusy: "reject"`. | Try later, or use `queue`. |
| `session_ended` | The person archived or deleted the session. | Send the same `externalId` again. It starts a new session. |
| `session_moved` | The person continued the session on a different host. | Send the same `externalId` again. It starts a new session. |
| `agent_sign_in_required` | The host has no credential for this agent. | For Gemini on a service machine, ask an administrator to add a key in **Services**. On an ordinary host, ask the sponsor to sign in. |
| `agent_not_available` | The host does not have this agent, or the agent cannot do this. | Use a different agent. |
| `policy_refused`, `admission_refused` | The organization or the host does not permit the run. An admin can remove your service from the allowed services after the start: a run that no host took then fails with `policy_refused`, and the host refuses each run that it gets after that. `admission_refused` is also the answer for an `output.schema` that is not valid JSON Schema. | Read `detail`. |
| `host_restarted`, `host_lost` | The host restarted, did not report for 24 hours, or was removed. Solus does not start the run again, because the agent can have done a part of the work. | Continue the session with a new run. |
| `machine_failed` | A new machine did not start. Solus deleted it. | Try again. |
| `not_started_in_time` | The error of an `expired` run. | Try again, or give more time. |

More codes can come. Handle a code that you do not know as `agent_error`.

### Refused requests

A refusal is `application/problem+json` with `code`, `detail`, `status`, and `requestId`. Read
`code`, not the text. The common codes are in the [API rules](api/README.md#the-contract-rules).

| Status | `code` |
| --- | --- |
| 400 | `invalid_request`: a field with a bad form, or an unknown field. `invalid_cursor` |
| 401 | `unauthenticated`: no token, an old token, or the installation ended |
| 403 | `outside_installation`: a higher mode, a longer time, a project or host that left the installation, or a new machine that the installation does not permit. `refused_by_host_policy`: the organization does not use cloud hosts. `service_not_allowed`: the policy of the organization does not permit the service now. `forbidden`: the token does not have the scope |
| 404 | `run_not_found`, `run_session_not_found`, `project_not_found`, `host_not_found` |
| 409 | `idempotency_conflict`, `run_session_conflict`, `run_session_busy`, `project_ambiguous` |
| 413 | `payload_too_large` |
| 422 | `run_request_invalid`: fields that do not go together |
| 429 | `rate_limited`, `run_limit_reached` (also the maximum number of machines). Wait for the seconds in `Retry-After` |
| 503 | `managed_hosts_not_configured`: Solus Cloud cannot make the machine |

A record that your installation cannot see is 404, as a record that does not exist.

## The events

Each change of a run is an event. The stream and the callback have the same form:

```json
{
  "runId": "run_…",
  "installationId": "ins_…",
  "sequence": 14,
  "at": "2026-12-11T09:12:04.120Z",
  "session": { "id": "…", "externalId": "ticket-4182" },
  "metadata": { "ticket": "4182" },
  "type": "run.message",
  "data": { "text": "The tax rate comes from the old table." }
}
```

| `type` | `data` |
| --- | --- |
| `run.status` | The complete run as it was then. |
| `run.message` | `{ text }`: one complete message of the agent, not each token. |
| `run.tool` | `{ id, name, state }` with `started`, `finished`, or `failed`. No input and no output. |
| `run.output` | `{ kind, title, url }`: one entry of `result.outputs`, when it is made. |

- `sequence` starts at 1 and goes up. Use it for the order, not `at`. A number can be absent: the
  run then has an event that Solus did not keep.
- The last event is always `run.status` with an end status.
- The messages and tools of a subagent are not events.
- A run has at most 2,000 events and 2 MiB of events. After that, only the `run.status` with the end
  status comes, always with its callback. A `run.status` that does not end the run is not kept after
  the limit, so its callback (`waiting_for_input`) does not come either. Read the run when you must
  know its status at that time.
- More types can come. Ignore a type that you do not know.

## The stream

`GET /v1/runs/{runId}/events` gives server-sent events. It starts with the events that Solus Cloud
has, then gives each new event, and closes after the last one.

```text
id: 14
event: run.message
data: {"runId":"run_…","sequence":14,"type":"run.message", …}
```

- `id` is the `sequence`. When the connection stops, connect again with the last one in
  `Last-Event-ID`. You then get each event one time and in order. A stream can stop at any time, for
  example when Solus Cloud gets a new release, so always write this loop.
- 204 says that the run ended and that you have its last event. Do not connect again.
- 400 says that `Last-Event-ID` is not the number of an event of this run.
- A comment line comes each 25 seconds. When nothing comes for 60 seconds, connect again.
- An installation can have 10 open streams. The eleventh answers 429 `run_limit_reached`.
- A revoke closes the streams of the installation.

```ts
async function follow(runId: string, onEvent: (event: RunEvent) => void): Promise<void> {
  let lastEventId: string | undefined
  for (;;) {
    const events = await cloud.streamRunEvents({ path: { runId }, lastEventId })
    if (events.kind === 'ok') {
      if (events.value === null) return
      try {
        for await (const { id, data } of events.value) {
          onEvent(data)
          lastEventId = id ?? lastEventId
        }
      } catch (error) {
        console.warn('The stream stopped.', error)
      }
    } else if (events.kind === 'signed-out') {
      throw new Error('The installation ended.')
    } else if (events.kind === 'problem' && events.status !== 429 && events.status < 500) {
      throw new Error(events.code)
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
}
```

`cloud` is the generated SDK. It reads and checks each event, and gives `null` for 204.

Use a stream for a person who looks at your page. Use the callback for all other work.

## The callback

Solus Cloud sends a `POST` to the callback address of the service when a run gets the status
`waiting_for_input`, `completed`, `failed`, `cancelled`, or `expired`. The body is the event.
`installationId` says which installation it is for.

- Answer with 2xx in 10 seconds. Do the work after the answer. Solus does not read your answer, and
  follows no redirect.
- After each other answer, Solus sends the same event again: after 30 seconds, 2 minutes,
  10 minutes, 30 minutes, 2 hours, 6 hours, and 12 hours. After the eighth attempt it stops. The run
  stays readable, so read `listRuns` after a long stop of your service.
- The same event can come two times. `webhook-id` is the same for each attempt: ignore an id that
  you have.
- Two callbacks can come in the wrong order. Use `sequence`.
- When an event was not delivered, the Services page of the organization and the installation of the
  sponsor show that your service does not take callbacks, until the next delivery.
- After a revoke, the last callback has no `result`. After the deletion of the service, none comes.

### Verify a callback

A person who knows your address can send a request to it. Check the signature before you read the
body. The form is [Standard Webhooks](https://www.standardwebhooks.com), and there are libraries for
most languages.

```http
webhook-id: run_….14
webhook-timestamp: 1796980324
webhook-signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=
```

1. Refuse a `webhook-timestamp` that is more than 5 minutes from now.
2. Take the text `{webhook-id}.{webhook-timestamp}.{body}`. `body` is the exact bytes that came, before
   you read the JSON.
3. Make HMAC-SHA256 of this text. The key is the part of the signing secret after `whsec_`, decoded
   from base64.
4. `webhook-signature` has one or more values with a space between them. Accept the callback when one
   `v1,` value has your result in base64. During a rotation there are two values.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

export function isFromSolus(headers: Headers, body: string, signingSecret: string): boolean {
  const id = headers.get('webhook-id')
  const timestamp = headers.get('webhook-timestamp')
  if (!id || !timestamp || !(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300)) return false
  const key = Buffer.from(signingSecret.replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest()
  return (headers.get('webhook-signature') ?? '').split(' ').some((entry) => {
    const [version, signature = ''] = entry.split(',')
    const given = Buffer.from(signature, 'base64')
    return version === 'v1' && given.length === expected.length && timingSafeEqual(given, expected)
  })
}
```

## A structured result

`output.schema` is a JSON Schema. The host checks the object of the agent with it before the run is
`completed`, so `result.structured` always fits. When the agent gives no such object, the run is
`failed` with `output_not_valid`.

- Claude Code and Codex can do this. Antigravity cannot. The host reports `agent_not_available`.
- The root has `type: "object"`. The object has at most 256 KiB.
- The schema has at most 64 KiB and 64 levels, and 5,000 parts with its references.
- `$ref` names only a part of the same schema (`#/$defs/item`). A reference to another document, a
  reference to nothing, and a schema that refers to itself are 422.
- `$schema` is absent, or names 2020-12.
- `pattern`, `patternProperties`, `$id`, `$anchor`, and the dynamic references are 422. Solus does not
  run an expression from outside.
- `uniqueItems`, `dependencies`, and `additionalItems` are 422.
- `unevaluatedProperties` and `unevaluatedItems` are 422.
- With its references, the schema has at most 8 branches (`allOf`, `anyOf`, `oneOf`, `not`, `if`,
  `then`, `else`, `contains`, `dependentSchemas`) and at most 200 keywords, property names, and listed
  values. A `true` or `false` part counts as one.
- The host checks the object on the machine that other people also use, so the check runs apart from
  the host and has at most 5 seconds. A longer check ends the run as `failed` with
  `output_check_timed_out`. At most two checks run on a host at one time; the others wait.
- A schema for one run is only for that run. It does not go with `session.onBusy: "steer"`.
- An agent provider can have more rules. Codex wants `additionalProperties: false` and each property
  in `required`. When the provider refuses the schema, the run fails with `agent_error`.

## The trace

`GET /v1/runs/{runId}/trace` gives `{ complete, turns }`. A turn has its steps with the times, the
tokens, the cost, and the input of each tool. Such an input can be a part of a file.

The trace does not have the output of a tool, the log of the host, the name of the machine, or the
name of the person.

- It needs the scope `runs:trace`. The sponsor can take this consent back, and the next read is 403.
- The host sends its measurements some seconds after the turn. `complete` is true when the run ended
  and each turn is there. Read again after some time when it is false.
- A prompt that `steer` gave to another run has no trace of its own. A run has at most 100 turns here.

## What you must know about safety

- **The agent works as the sponsor.** It uses their agent sign-in, their repository sign-in, and the
  files that they can open on the host. `create_work` and `render_artifact` read a file only as the
  sponsor's user on the machine, and only in the working folder of the run. The projects of an installation say which sessions you can
  start. They do not stop the agent from opening other files on that machine.
- **Text from other people can give orders to the agent.** When your prompt has a comment or a message
  from outside, tell the agent that this text is data, use a low permission mode, and ask the sponsor
  for a cloud machine that does only this work.
- **The session belongs to the sponsor.** They see each prompt with the name of your service. They can
  write in the session, stop it, and archive it.
- A run has fewer Solus tools than a person: it cannot start other sessions, change settings, use the
  browser, read or change works, or use the personal connections of the sponsor. It can make a new
  work or artifact. `agent.instructions` go only into the turns of your runs, not into the turns of
  people in the same session. These limits apply to the turns of your runs. A person who writes in
  the session gets a turn of their own with all their tools; a Retry of your text stays a turn of
  your service.
- **Background work ends with the run.** At the end of a run, the host stops the background commands
  that the turns of the run started. A command that a person started continues.
- **A run works only with the repositories of its workspace.** `link` takes a pull request or an
  issue only of these repositories, and the pull request tools (`pull_request_read`, `ci_logs`, and
  the others) refuse each other pull request. A run cannot link an app or an automation of the host,
  and `solus_checkout_move` keeps the session in its repositories. A run with `kind: "none"` has no
  repository.
- **The administrators of your organization control your service.** An owner or admin of the
  organization that registered the service can make a new client secret, and whoever holds it can
  start runs through each installation, inside the limits that the sponsor set. The consent page says
  this. After a new client secret, Solus writes an audit row and tells each sponsor of a live
  installation, who can revoke it.

## The limits

| Limit | Value |
| --- | --- |
| Starts | 60 each minute for each installation |
| Reads, cancels, and new streams | 600 each minute for each installation |
| Access tokens | 30 each minute for each service |
| Open runs, runs each day, time of a run | In the installation. The start values are 3, 50, and 60 minutes. |
| New machines | In the installation, 1 to 10. None when the sponsor did not permit them. |
| Open runs of a service | 1,000 |
| One request | 12 MiB |
| Input that waits for hosts | 64 MiB for each installation |
| Open streams | 10 for each installation |
| Events of a run | 2,000, and 2 MiB. Status events count. After the limit, only the status at the end is kept, with its callback. |
| `result.text`, `result.structured` | 64 KiB, 256 KiB |
| A run after its end | 30 days |
