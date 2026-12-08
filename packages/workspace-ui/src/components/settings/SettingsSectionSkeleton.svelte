<script lang="ts">
  import { Skeleton } from "../ui/skeleton";

  const ROW_WIDTHS = [72, 88, 61, 79];
</script>

<div class="flex flex-col gap-10">
  {#each ROW_WIDTHS as width, i (i)}
    <div class="@container/section">
      <div
        class="flex flex-col gap-3 @min-[44rem]/section:grid @min-[44rem]/section:grid-cols-[13rem_minmax(0,1fr)] @min-[44rem]/section:gap-x-10"
      >
        <div class="flex flex-col gap-2 @min-[44rem]/section:pt-4">
          <Skeleton class="h-3.5 w-28 rounded-[0.1875rem] opacity-70" />
          <Skeleton class="hidden h-2 w-36 rounded-[0.1875rem] opacity-45 @min-[44rem]/section:block" />
        </div>
        <div class="flex flex-col border-t border-(--hairline-strongest) [&>*+*]:border-t [&>*+*]:border-(--hairline)">
          {#each [0, 1] as row (row)}
            <div class="flex items-center justify-between gap-4 py-3.5">
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                <Skeleton
                  class="h-2.5 rounded-[0.1875rem] opacity-70"
                  style="width:{width / 3}%"
                />
                <Skeleton
                  class="h-2 rounded-[0.1875rem] opacity-45"
                  style="width:{width}%"
                />
              </div>
              <Skeleton class="h-6 w-11 shrink-0 rounded-full opacity-60" />
            </div>
          {/each}
        </div>
      </div>
    </div>
  {/each}
</div>
