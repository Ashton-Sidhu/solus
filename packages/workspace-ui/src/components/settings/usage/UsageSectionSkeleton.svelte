<script lang="ts">
  import { Skeleton } from "../../ui/skeleton";
  import UsageReadingSkeleton from "./UsageReadingSkeleton.svelte";
</script>

<section aria-hidden="true" class="flex flex-col gap-5 border-b border-border/60 pb-6 last-of-type:border-b-0">
  <div class="flex min-h-6 items-center gap-2.5">
    <Skeleton class="size-4.5 rounded-full" />
    <Skeleton class="h-3.5 w-28 rounded" />
  </div>
  <UsageReadingSkeleton layout="windows" index={0} />
</section>
