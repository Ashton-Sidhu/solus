<script lang="ts">
  import { BOOT_SPLASH_MARK_SIZE, LOADING_MARK } from "../../lib/boot-splash";
  import { keepLoadingMarkInPhase } from "../../lib/loading-mark";
</script>

<div class="fixed inset-0 z-[10005] grid place-items-center bg-(--solus-edge-bg)" aria-hidden="true">
  <span class="*:size-full" style:width={BOOT_SPLASH_MARK_SIZE} style:height={BOOT_SPLASH_MARK_SIZE} {@attach keepLoadingMarkInPhase}>{@html LOADING_MARK}</span>
</div>
