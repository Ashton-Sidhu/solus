<script lang="ts">
  import type { RootContent } from 'hast'
  import MarkdownNode from './MarkdownNode.svelte'
  import CodeBlock from '../ui/CodeBlock.svelte'
  import CodeSpan from '../ui/CodeSpan.svelte'
  import MarkdownAlert from '../ui/MarkdownAlert.svelte'
  import MarkdownListItem from '../ui/MarkdownListItem.svelte'
  import ReplyImage from '../conversation/ReplyImage.svelte'
  import MarkdownLink from '../conversation/MarkdownLink.svelte'
  import MermaidBlock from '../conversation/MermaidBlock.svelte'
  import Media from '../media/Media.svelte'
  import PersonMention from '../mentions/PersonMention.svelte'
  import { alertKind, elementAttributes, fencedCode, mermaidFenceSource, nodeText, paragraphLocalVideoSource, personMentionOf, taskCheckbox, voidElements, type MarkdownPolicy } from './lib/github-markdown'

  let { node, policy, parentTag = '', hideTaskCheckbox = false, inLink = false }: {
    node: RootContent
    policy: MarkdownPolicy
    parentTag?: string
    hideTaskCheckbox?: boolean
    inLink?: boolean
  } = $props()
  const element = $derived(node.type === 'element' ? node : null)
  const alert = $derived(element ? alertKind(element) : null)
  const localVideo = $derived(element && policy === 'local' ? paragraphLocalVideoSource(element) : '')
  const checkbox = $derived(element ? taskCheckbox(element) : undefined)
  const mermaid = $derived(element ? mermaidFenceSource(element) : null)
  const fence = $derived(element ? fencedCode(element) : null)
  const mention = $derived(element && policy === 'local' ? personMentionOf(element) : null)
  const attributes = $derived(element ? elementAttributes(element) : {})
</script>

{#snippet children()}
  {#if element}
    {#each element.children as child, index (index)}
      <MarkdownNode node={child} {policy} parentTag={element.tagName} hideTaskCheckbox={hideTaskCheckbox || !!checkbox} inLink={inLink || element.tagName === 'a'} />
    {/each}
  {/if}
{/snippet}

{#if node.type === 'text'}
  {node.value}
{:else if element}
  {#if alert}
    <MarkdownAlert alertType={alert} content={children} />
  {:else if mermaid !== null}
    <MermaidBlock text={mermaid} />
  {:else if fence}
    <CodeBlock text={fence.text} lang={fence.lang} />
  {:else if element.tagName === 'image-set'}
    <span class="@container block my-[0.65em] first:mt-0 last:mb-0">
      <span class="grid items-start gap-3 [&_img]:object-contain {element.children.length > 1 ? '@min-[26rem]:grid-cols-2' : ''}">
        {@render children()}
      </span>
    </span>
  {:else if parentTag === 'image-set'}
    <ReplyImage
      href={String(element.properties.src)}
      text={String(element.properties.alt || element.properties.title || '')}
      title={element.properties.title ? String(element.properties.title) : undefined}
      {attributes}
    />
  {:else if element.tagName === 'img' || element.tagName === 'video'}
    <Media
      variant="document"
      kind={element.tagName === 'video' ? 'video' : undefined}
      href={String(element.properties.src ?? '')}
      text={String(element.properties.alt ?? '')}
      title={element.properties.title ? String(element.properties.title) : undefined}
      opensViewer={!inLink}
      {attributes}
    />
  {:else if localVideo}
    <Media variant="document" kind="video" href={localVideo} />
  {:else if checkbox}
    <MarkdownListItem task checked={!!checkbox.properties.checked}>{@render children()}</MarkdownListItem>
  {:else if hideTaskCheckbox && element.tagName === 'input' && element.properties.type === 'checkbox'}
  {:else if element.tagName === 'code' && parentTag !== 'pre'}
    <CodeSpan text={nodeText(element)} />
  {:else if mention}
    <PersonMention {mention} />
  {:else if element.tagName === 'a' && policy === 'local'}
    <MarkdownLink href={String(element.properties.href ?? '')} text={nodeText(element)}>{@render children()}</MarkdownLink>
  {:else if element.tagName === 'table'}
    <div class="max-w-full overflow-x-auto"><table {...attributes}>{@render children()}</table></div>
  {:else if voidElements.has(element.tagName)}
    <svelte:element this={element.tagName} {...attributes} />
  {:else}
    <svelte:element this={element.tagName} {...attributes}>{@render children()}</svelte:element>
  {/if}
{/if}
