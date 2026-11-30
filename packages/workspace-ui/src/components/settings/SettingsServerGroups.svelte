<script lang="ts">
  /** A page of host records or per-server tools with all servers in scope
   *  (docs/plans/settings-scope.md): each server under its name, the primary
   *  server first. With one server, the page shows only that server's part. */
  import type { Snippet } from "svelte";

  interface ScopedHost {
    serverId: string;
    label: string;
  }

  let { hosts, children }: { hosts: ScopedHost[]; children: Snippet<[ScopedHost]> } = $props();
</script>

{#if hosts.length === 1}
  {@render children(hosts[0])}
{:else}
  {#each hosts as host, index (host.serverId)}
    <section aria-label="On {host.label}" class="flex flex-col gap-10 {index > 0 ? 'border-t border-border/50 pt-10' : ''}">
      <h2 class="text-lg font-medium text-foreground">On {host.label}</h2>
      {@render children(host)}
    </section>
  {/each}
{/if}
