# Keeping the reader’s place in a transcript

Loading older history can prepend content inside the first visible turn. The row’s top then stays fixed while the text moves. Keep the turn’s identity across pages and anchor a visible element inside it. Replacing the row destroys the anchor and its measured height together.

The [virtualizer](../../packages/workspace-ui/src/components/conversation/lib/transcript-virtualizer.svelte.ts) and [end-follow logic](../../packages/workspace-ui/src/components/conversation/lib/response-scroll.ts) must distinguish a layout correction from a reader’s gesture. Both can change the scroll position in the same frame. Ignoring a correction makes the content jump. Treating it as input can pull a reader back to the end.

Svelte can remove rows before it updates the spacer heights. A layout read in that gap lets the browser clamp the scroll position to a temporarily shorter list. Keep the list tall enough throughout the update. A resize observer runs too late to prevent the clamp.
