<script lang="ts">
  import { untrack } from "svelte";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { voiceModelToast } from "./lib/voice-model-toast";

  const TOAST_ID = "voice-model";
  const FAILURE_TOAST_MS = 10_000;

  const host = $derived(hosts.transcription);
  const state = $derived(host?.capabilityRecord?.voiceModel === true ? host.voiceStatus.state : null);

  $effect(() => {
    const notice = voiceModelToast(state);
    untrack(() => {
      if (!notice) {
        toasts.dismiss(TOAST_ID);
        return;
      }
      toasts.show({
        id: TOAST_ID,
        message: notice.message,
        description: notice.description,
        variant: notice.variant,
        duration: notice.canRetry ? FAILURE_TOAST_MS : undefined,
        closeButton: true,
        action: notice.canRetry
          ? {
              label: "Retry",
              onAction: () => {
                void host?.retryVoiceModel();
                requestInputFocus();
              },
            }
          : undefined,
      });
    });
  });

  $effect(() => () => {
    toasts.dismiss(TOAST_ID);
  });
</script>
