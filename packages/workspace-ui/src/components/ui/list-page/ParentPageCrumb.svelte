<script lang="ts">
  import { ChevronLeft as CaretLeftIcon } from "@lucide/svelte";
  import { navPageSpec, type NavPage } from "../../../lib/page-nav";
  import { SUB_PAGE_CRUMB_BTN } from "./sub-page-styles";

  interface Props {
    page: NavPage;
    onOpen: () => void;
  }
  let { page, onOpen }: Props = $props();

  const spec = $derived(navPageSpec(page));
</script>

<button
  type="button"
  class="{SUB_PAGE_CRUMB_BTN} text-workspace-chrome @max-[30rem]/pane:size-11! @max-[30rem]/pane:justify-center @max-[30rem]/pane:rounded-lg @max-[30rem]/pane:px-0 @max-[30rem]/pane:text-foreground"
  onclick={onOpen}
  title="Back to {spec.label}"
  aria-label="Back to {spec.label}"
  data-testid="parent-page-crumb"
>
  <span class="@max-[30rem]/pane:hidden">{spec.label}</span>
  <CaretLeftIcon size={19} class="hidden @max-[30rem]/pane:block" />
</button>
<span
  class="shrink-0 px-[3px] text-workspace-chrome text-muted-foreground opacity-30 @max-[30rem]/pane:hidden"
  aria-hidden="true">/</span
>
