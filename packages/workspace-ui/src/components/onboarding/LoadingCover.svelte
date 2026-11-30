<script lang="ts">
  /**
   * The loading screen inside the app, while onboarding loads: the splash's mark,
   * size, and background, in the splash's own cycle (`keepLoadingMarkInPhase`).
   * The splash hands over to it, and it hands over to the onboarding intro, which
   * starts from the same mark (docs/plans/one-page-onboarding.md decision 8).
   */
  import { BOOT_SPLASH_MARK_SIZE, LOADING_MARK } from "../../lib/boot-splash";
  import { keepLoadingMarkInPhase } from "../../lib/loading-mark";
</script>

<div class="fixed inset-0 z-[10005] grid place-items-center bg-(--solus-edge-bg)" aria-hidden="true">
  <span class="*:size-full" style:width={BOOT_SPLASH_MARK_SIZE} style:height={BOOT_SPLASH_MARK_SIZE} {@attach keepLoadingMarkInPhase}>{@html LOADING_MARK}</span>
</div>
