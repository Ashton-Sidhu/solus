<script lang="ts">
  import { untrack, type Snippet } from 'svelte'
  import { githubMediaSources } from './lib/github-media.svelte'

  let { serverId, source, repository, withSource }: {
    serverId: string
    source: string
    repository: string | undefined
    withSource: Snippet<[string | null]>
  } = $props()

  $effect(() => {
    const host = serverId
    const media = source
    const inRepository = repository
    untrack(() => githubMediaSources.request(host, media, inRepository))
  })

  const src = $derived(githubMediaSources.sourceFor(serverId, source, repository))
</script>

{@render withSource(src)}
