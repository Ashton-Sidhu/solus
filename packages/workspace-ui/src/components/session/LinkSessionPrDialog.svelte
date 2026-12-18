<script lang="ts">
  import { onDestroy } from "svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { prLinkInput, unlinkedPullRequests } from "@solus/client-core/session-pr-picker";
  import { isSolusApiId } from "@solus/contracts/uplink";
  import { getPullRequestsContext, getWorkspaceContext, serversStore } from "../../contexts";
  import { sessionPullRequestsStore } from "../../contexts/prs/session-pull-requests.store.svelte";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { checkoutRoot } from "../../contexts/workspace/run-location";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { matchesSearch } from "../../lib/search-match";
  import { toasts } from "../../lib/toasts";
  import { prStatusBadge } from "../prs/lib/pr-utils";
  import * as Command from "../ui/command";
  import { GitPullRequestIcon } from "../ui/octicons";
  import SessionLinkPicker from "./SessionLinkPicker.svelte";
  import { PullRequestSearch } from "./unified-picker/lib/pull-request-search.svelte";

  interface Props {
    serverId: string;
    sessionId: string;
    onClose: () => void;
  }

  let { serverId, sessionId, onClose }: Props = $props();
  const workspace = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const search = new PullRequestSearch();
  let query = $state("");
  let linkingUrl = $state<string | null>(null);
  const listed = $derived(sessionListStore.listed(sessionId));
  const tabId = $derived(workspace.tabIdForHostSession(sessionId, serverId));
  const repository = $derived(listed?.repositoryKey ?? null);
  const scope = $derived.by(() => {
    if (repository) return repository;
    const run = tabId ? workspace.sessionFor(tabId)?.run : null;
    return run ? checkoutRoot(run) : listed?.projectPath;
  });
  const links = $derived(sessionPullRequestsStore.linksFor(sessionId));
  const input = $derived(prLinkInput(query, repository, links));
  const canLink = $derived(
    canDriveSession(serverId, sessionId) && serversStore.readinessFor(serverId).readiness === "ready",
  );
  const canSearch = $derived(canLink && scope && scope !== "~" && !isSolusApiId(serverId));
  const available = $derived(unlinkedPullRequests(search.results.map(({ pullRequest }) => pullRequest), links));
  const results = $derived(
    input.kind === "search" && input.query && !search.answers(input.query)
      ? available.filter((pr) => matchesSearch(`${pr.title} #${pr.number} ${pr.author}`, input.query))
      : available,
  );

  $effect(() => {
    if (input.kind !== "search" || !canSearch || !scope) {
      search.reset();
      return;
    }
    const host = serverId;
    const project = scope;
    const source = tabId;
    search.search(input.query, [{
      serverId: host,
      projectRoot: project,
      label: project,
      query: (filter) => {
        const ctx = workspace.ctxForEnvironment(project, null, source ?? "");
        return pullRequests.projects.get(serverConnections.apiFor(host), host, ctx).query(filter);
      },
    }]);
  });
  onDestroy(() => search.reset());

  function close() {
    onClose();
    requestInputFocus();
  }

  async function pick(url: string) {
    if (!canLink || linkingUrl) return;
    const prompt = workspace.ui.linkPrompt;
    linkingUrl = url;
    try {
      await sessionPullRequestsStore.link(serverId, sessionId, url);
      if (workspace.ui.linkPrompt === prompt) close();
    } catch (error) {
      toasts.error("Couldn't link the pull request", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      linkingUrl = null;
    }
  }
</script>

<SessionLinkPicker title="Link a pull request" placeholder="Search pull requests, enter #123 or paste a URL" bind:query onClose={close}>
  {#if !canLink}
    <p class="px-2.5 py-3 text-center text-muted-foreground">Linking is unavailable for this session.</p>
  {:else if input.kind === "direct"}
    {@const { url, label } = input}
    <Command.Item value={url} onSelect={() => void pick(url)} disabled={!!linkingUrl}>
      <GitPullRequestIcon size={14} />
      <span class="min-w-0 flex-1 truncate">{label}</span>
      <span class="text-muted-foreground">{linkingUrl ? "Linking…" : "Link"}</span>
    </Command.Item>
  {:else if input.kind === "linked"}
    <p class="px-2.5 py-3 text-center text-muted-foreground">This pull request is already linked.</p>
  {:else if input.kind === "invalid" || !canSearch}
    <p class="px-2.5 py-3 text-center text-muted-foreground">Paste the full URL of a GitHub pull request.</p>
  {:else if search.loading}
    <p class="px-2.5 py-3 text-center text-muted-foreground">Searching…</p>
  {:else if search.error}
    <p class="px-2.5 py-3 text-xs text-(--failure)">{search.error}</p>
  {:else if results.length}
    <Command.Group heading={query.trim() ? "Results" : "Open pull requests"}>
      {#each results as pr (pr.url)}
        {@const badge = prStatusBadge(pr)}
        {@const Icon = badge?.Icon ?? GitPullRequestIcon}
        <Command.Item value={pr.url} onSelect={() => void pick(pr.url)} disabled={!!linkingUrl}>
          <span style:color={badge?.tone} title={badge?.label}><Icon size={14} /></span>
          <span class="min-w-0 flex-1 truncate">{pr.title}</span>
          <span class="shrink-0 text-muted-foreground">{linkingUrl === pr.url ? "Linking…" : `#${pr.number}`}</span>
        </Command.Item>
      {/each}
    </Command.Group>
  {:else}
    <p class="px-2.5 py-3 text-center text-muted-foreground">{query.trim() ? "No pull requests match" : "No open pull requests to link"}</p>
  {/if}
</SessionLinkPicker>
