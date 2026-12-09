<script lang="ts">
  import { getAllContexts, mount, unmount, untrack, type ComponentProps } from "svelte";
  import SessionWindowRoot from "./SessionWindowRoot.svelte";

  let { sessionWindow, onAttachFile, onScreenshot }: ComponentProps<typeof SessionWindowRoot> = $props();

  const context = getAllContexts();

  $effect(() => {
    const props: ComponentProps<typeof SessionWindowRoot> = {
      get sessionWindow() { return sessionWindow; },
      get onAttachFile() { return onAttachFile; },
      get onScreenshot() { return onScreenshot; },
    };
    const root = untrack(() => mount(SessionWindowRoot, { target: sessionWindow.root, props, context }));
    return () => void unmount(root);
  });
</script>
