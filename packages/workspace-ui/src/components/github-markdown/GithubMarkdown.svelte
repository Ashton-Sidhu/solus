<script lang="ts">
  import MarkdownNode from './MarkdownNode.svelte'
  import { setMediaGallery } from '../media/lib/media-gallery'
  import { galleryImages, parseGithubMarkdown, type MarkdownPolicy } from './lib/github-markdown'

  let { source, policy = 'remote', lineBreaks = false, baseUrl }: { source: string; policy?: MarkdownPolicy; lineBreaks?: boolean; baseUrl?: string } = $props()
  const tree = $derived(parseGithubMarkdown(source, policy, lineBreaks, baseUrl))
  setMediaGallery(() => galleryImages(tree))
</script>

{#each tree.children as node, index (index)}
  <MarkdownNode {node} {policy} />
{/each}
