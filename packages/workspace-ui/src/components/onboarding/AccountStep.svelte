<script lang="ts">
  import { Server as ServerIcon } from "@lucide/svelte";
  import WorkspaceMark from "../ui/WorkspaceMark.svelte";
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
    icon={WorkspaceMark}
    detail="Opens app.solus.sh with the cloud machines in your account."
    isChosen={store.choice === "account"}
    onchoose={() => store.chooseSetup("account")}
  />
  <ChoiceRow
    title="Continue without an account"
    icon={ServerIcon}
    detail="Solus connects to {store.pageHostName}, the server of this page. You can sign in later in Settings."
    isChosen={store.choice === "local"}
    onchoose={() => store.chooseSetup("local")}
  />
</div>
