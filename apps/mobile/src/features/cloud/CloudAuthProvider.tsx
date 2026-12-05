import type { ReactNode } from "react";

import { cloudAccountService, deactivateCloudRelayAccount } from "./cloudAccountService";
import { resolveCloudPublicConfig } from "./publicConfig";

const cloudConfig = resolveCloudPublicConfig();
const publishableKey = cloudConfig.relay.url ? cloudConfig.clerk.publishableKey : null;

let clerkModule: typeof import("@clerk/expo") | null = null;
let clerkTokenCache: (typeof import("@clerk/expo/token-cache"))["tokenCache"] | null = null;

if (publishableKey) {
  const loadedClerk: typeof import("@clerk/expo") = require("@clerk/expo");
  const loadedTokenCache: typeof import("@clerk/expo/token-cache") = require("@clerk/expo/token-cache");
  clerkModule = loadedClerk;
  clerkTokenCache = loadedTokenCache.tokenCache;
  cloudAccountService.attach(loadedClerk.getClerkInstance({ publishableKey }));
} else {
  deactivateCloudRelayAccount();
}

export function CloudAuthProvider(props: { readonly children: ReactNode }) {
  if (!publishableKey || !clerkModule || !clerkTokenCache) {
    return props.children;
  }

  const { ClerkProvider } = clerkModule;
  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={clerkTokenCache}>
      {props.children}
    </ClerkProvider>
  );
}
