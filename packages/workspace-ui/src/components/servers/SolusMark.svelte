<script lang="ts">
  interface Props {
    size?: number;
    class?: string;
    "aria-label"?: string;
  }

  let { size = 15, class: className = "", "aria-label": ariaLabel }: Props = $props();
</script>

<svg
  viewBox="0 0 18 18"
  width={size}
  height={size}
  class={className}
  role={ariaLabel ? "img" : undefined}
  aria-label={ariaLabel}
  aria-hidden={ariaLabel ? undefined : "true"}
>
  <circle cx="9" cy="9" r="4.8" class="fill-[#b45a3c]" />
  <g fill="none" stroke-width="1.7" stroke-linecap="round" class="stroke-[#d97757]">
    <path d="M9,1 A8,8 0 0 1 17,9" />
    <path d="M15.72,14.44 A8,8 0 0 1 6.44,16.68" />
    <path d="M2.28,14.44 A8,8 0 0 1 1,6.44" />
  </g>
</svg>
