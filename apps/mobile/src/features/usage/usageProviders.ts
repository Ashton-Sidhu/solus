import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { providerColors, type UsageProviderKind } from "./providerColors";

export function useProviderColors(): Record<UsageProviderKind, string> {
  return providerColors(useAppearancePreferences().themeAppearance);
}
