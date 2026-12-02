<script lang="ts">
  /**
   * Step 1 of a web client that a host serves (one-page-onboarding decision 13):
   * the account lives at Solus Cloud, so signing in goes there, where the
   * account's hosts are. Without an account, the page goes on with its server.
   */
  import ChoiceRow from "./ChoiceRow.svelte";
  import { onboardingStore as store } from "./onboarding.store.svelte";
  import { handleRadioGroupKeydown } from "./lib/radio-keys";
  import type { SetupChoice } from "./lib/onboarding-model";

  const CHOICES: SetupChoice[] = ["account", "local"];
  let group = $state<HTMLDivElement | null>(null);
</script>

<div bind:this={group} role="radiogroup" aria-label="Sign in to Solus Cloud" tabindex="-1" onkeydown={(event) => void handleRadioGroupKeydown(event, CHOICES, store.choice, (next) => store.chooseSetup(next), group)}>
  <ChoiceRow
    title="Sign in to Solus Cloud"
    detail="Opens app.solus.sh with the hosts of your account. To use {store.pageHostName} there too, link it in Settings → Hosts."
    isChosen={store.choice === "account"}
    onchoose={() => store.chooseSetup("account")}
  />
  <ChoiceRow
    title="Continue without an account"
    detail="Solus connects to {store.pageHostName}, the server of this page. You can sign in later in Settings."
    isChosen={store.choice === "local"}
    onchoose={() => store.chooseSetup("local")}
  />
</div>
