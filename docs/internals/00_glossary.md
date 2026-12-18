# Solus glossary

Use these terms in code, plans, and conversation. When reading T3 Code or older mobile code, see [T3 Code terminology](#t3-code-terminology).

## People and agents

| Term | Meaning |
| --- | --- |
| You | In [AGENTS.md](../../AGENTS.md), the agent reading the instructions and changing Solus. |
| We, us, maintainers | The people building Solus and giving those instructions. |
| User | The person directing agents through Solus. |
| Agent | A coding agent running in Solus, such as Claude Code, Codex, or Antigravity. |

## Hosts and clients

| Term | Meaning |
| --- | --- |
| Host | A machine running a Solus server. The host holds the files, credentials, and state that its sessions use. |
| Solus server | The process on a host that handles client requests and runs agents. |
| Client | The desktop, web, or mobile UI. A client can connect to several hosts. The desktop app can also run a server. |
| Data directory | Where a server stores its state. The standalone server uses `SOLUS_DATA_DIR` (default `~/.solus`). Desktop uses Electron’s `userData` directory. |

## Projects and folders

A project can include an API and a web app. If a session starts in the API and also uses the web app, the API is its **project folder** and the web app is a **session folder**.

| Term | Meaning |
| --- | --- |
| Project | A named set of one or more folders with shared setup for its sessions. |
| Shared project | A Solus Cloud organization’s project. |
| Folder | A directory or repository on a host. |
| Container | A directory outside Git that holds at least two repositories. It can be a project’s only folder. The container itself stays out of the host’s folder list. |
| Working directory | The directory on the host where the agent runs (`cwd`). |
| Project folder | The repository root containing the working directory, or the working directory itself if outside Git. A container session uses the container. A worktree session keeps the original folder as its project folder. |
| Session folder | An additional folder available to one session. It can be another project member on that host, a repository discovered in a container, or a folder attached to the session. |
| [Worktree](../user/worktrees.md) | A separate Git checkout where a session can work on a branch without changing files in the original checkout. |
| Task folder | A directory for a session working in isolated checkouts of several repositories. It holds one worktree per selected repository and preserves their relative paths. |

Older storage and code use **codebase** for a project.

## Workspace and conversation

| Term | Meaning |
| --- | --- |
| Workspace | The interface where the user directs agent work. |
| Pane | A region of the workspace that displays content. Use the pane model’s **pane** and **slot** terms instead of “viewer,” “split,” or “secondary.” |
| Session | The durable conversation and work history. It survives closing a tab, stopping an agent, or switching providers. |
| Tab | The mounted client state through which a user interacts with a session. |
| Turn | One cycle from user input through the agent’s response, including the events it emits. |
| Work | A document, slide deck, or artifact that Folio saves and manages. |

## Providers

| Term | Meaning |
| --- | --- |
| [Provider](adding-a-provider.md) or agent backend | The runtime and adapter that Solus uses to run an agent. |
| Adapter | The code that translates between Solus operations and a provider’s protocol, including converting native events into Solus events. |
| [Provider instance](../../packages/contracts/src/provider-instances.ts) | A named configuration of a provider, with settings such as its executable path and default model. |
| Provider session | The conversation state a provider maintains for an agent. A single Solus session can span several provider sessions. |
| [Permission mode](../user/permission-modes.md) | The policy that governs which actions the agent can take and when it needs approval. Solus includes `plan` among its permission modes. |

## Orchestration

| Term | Meaning |
| --- | --- |
| Command | A request to do something, such as start a turn. The operation may continue after the caller receives a reply. |
| Event | A report that something happened, such as a tool finishing or a session changing status. Some events are transient. |
| [Session orchestrator](../../packages/server/src/execution/orchestration/session-orchestrator.ts) | The service that coordinates requests, progress, and replies between sessions, including sessions on different hosts. |
| Projection or read model | A view of data prepared for a reader. For example, a [transcript projection](../../packages/server/src/data/sessions/result-projection.ts) can give the client a tool result’s status and size while leaving the full result on the host. |
| Outbox | A queue of [issue writes between hosts](issue-writes-between-hosts.md). A desktop or web client delivers each write to the host that handles the issue. |
| Receipt | A record the receiving host keeps for a person and a write so that delivery retries apply the change only once. |

## Outside services

| Term | Meaning |
| --- | --- |
| [Outside service](../api/outside-services.md) | Software that is not Solus and that starts or continues sessions through Solus Cloud. An organization registers it. |
| Installation | The consent of one person for one service in one organization. It has the access of that person and no more. |
| Sponsor | The person who made an installation. The agent of a service run works as this person. |
| [Service run](service-runs.md) | One request of a service: a new session or the continuation of one, on one host. |
| Service machine | A cloud machine that Solus makes for one installation. |

## T3 Code terminology

The [T3 Code glossary](https://github.com/pingdotgg/t3code/blob/main/docs/internals/00_glossary.md) uses some familiar words differently. Use the Solus terms above for new code, including [mobile code](../../apps/mobile/AGENTS.md#rules).

| T3 Code term | How to read it in Solus |
| --- | --- |
| Environment | Host. |
| Project, workspace root | A T3 project corresponds to a Solus **folder**. Its workspace root is that folder’s path on the host. A Solus project can span several folders. |
| Thread | **Session** in Solus. This is the conversation the user returns to. |
| Session | **Provider session** in Solus. This is the runtime state attached to a T3 thread. |
| T3 home | T3 Code’s base data directory. For Solus, use the server’s data directory. |
| Driver | The integration for one kind of provider. In Solus, look for the provider’s `AgentBackend` implementation. |
| Runtime mode, interaction mode | T3 distinguishes permissions from how the agent works, such as planning. In Solus, check `PermissionMode` for both approvals and plan mode. |
| Checkpoint | T3 saves a workspace snapshot under a hidden Git ref for diffs and restores. This is specific to T3’s checkpoint mechanism. |
| Orchestrator | T3 processes commands in order and derives events from the current state. The Solus session orchestrator coordinates sessions. |
| Command receipt | T3 saves a command’s result for retries. The Solus receipt described above applies specifically to a write between hosts. |
| Outbox effect, effect worker | T3 records pending work alongside events. A worker runs it after the transaction commits and reports the result as another command. |

In older mobile code where `projectId` and `solusProjectId` appear together, the former identifies a folder and the latter identifies the Solus project. Current Solus project stores use `projectId` for the project.
