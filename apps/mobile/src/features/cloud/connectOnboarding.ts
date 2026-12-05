import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { isConnectOnboardingOptedOut } from "./connectOnboardingOptOut";


const PRESENT_ONBOARDING_DELAY_MS = 600;

interface PendingRequest {
  readonly accountId: string;
  readonly timer: ReturnType<typeof setTimeout>;
}

let pending: PendingRequest | null = null;

export function requestConnectOnboarding(accountId: string): void {
  clearConnectOnboardingRequest();
  const request: PendingRequest = {
    accountId,
    timer: setTimeout(() => {
      void (async () => {
        const optedOut = await isConnectOnboardingOptedOut(accountId).catch(() => false);
        if (pending !== request) return;
        if (optedOut) {
          pending = null;
          return;
        }
        whenRootNavigationReady(() => {
          if (pending !== request) return;
          pending = null;
          rootNavigationRef.navigate("ConnectOnboarding");
        });
      })();
    }, PRESENT_ONBOARDING_DELAY_MS),
  };
  pending = request;
}

export function clearConnectOnboardingRequest(): void {
  if (pending === null) return;
  clearTimeout(pending.timer);
  pending = null;
}
