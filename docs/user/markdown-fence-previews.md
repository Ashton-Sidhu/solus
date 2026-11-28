# Preview Markdown in a reply

An agent can put Markdown in a fenced block with the `md` or `markdown` language, for example a release note or a README section. The block shows the source.

On desktop and web, select **Preview** in the block's header to see the Markdown rendered in place. Solus renders it with the same renderer as the reply, so headings, lists, tables, links, and nested code blocks look as they do in a reply. Select **Source** to show the source again. **Copy** always copies the source, in both views.

**Preview** appears when the block is complete. While the agent writes the block, it stays source. Front matter at the top of the block (a `---` block of YAML properties) does not show in the preview. The source and **Copy** keep it.

The preview is not kept. When the conversation mounts again, the block shows its source.

On iOS and Android, the block shows its source. The mobile app follows T3 Code, which has no Markdown preview on mobile.
