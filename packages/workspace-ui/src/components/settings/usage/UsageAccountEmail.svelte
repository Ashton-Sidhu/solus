<script lang="ts">
  interface Props {
    email: string;
    class?: string;
    label?: string;
  }

  let { email, class: className = "", label = "Show email" }: Props = $props();
  let revealedEmail = $state<string | null>(null);
  const revealed = $derived(revealedEmail === email);
</script>

{#if email.includes("@")}
  <button
    type="button"
    onclick={() => (revealedEmail = revealed ? null : email)}
    aria-pressed={revealed}
    aria-label={revealed ? "Hide account email" : "Reveal account email · " + label}
    title={revealed ? "Click to hide email" : "Click to reveal email"}
    class="cursor-pointer truncate rounded-sm text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring {className}"
  >
    {revealed ? email : label}
  </button>
{:else}
  <span class="truncate text-xs text-muted-foreground {className}">{email}</span>
{/if}
