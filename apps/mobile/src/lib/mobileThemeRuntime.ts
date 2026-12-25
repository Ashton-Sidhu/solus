import { BUILT_IN_THEME_IDS, type BuiltInThemeId } from "@solus-mobile/lib/shared/themePalettes";
import {
  DEFAULT_MOBILE_THEME_ID,
  type MobileThemeAppearance,
  type MobileThemeId,
} from "./mobileTheme";

export type MobileUniwindThemeName =
  | MobileThemeAppearance
  | `${BuiltInThemeId}-${MobileThemeAppearance}`;

export const UNIWIND_THEME_NAMES: readonly MobileUniwindThemeName[] = [
  "light",
  "dark",
  ...BUILT_IN_THEME_IDS.flatMap((themeId) => [
    `${themeId}-light` as const,
    `${themeId}-dark` as const,
  ]),
];

export function getMobileUniwindThemeName(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): MobileUniwindThemeName {
  return themeId === DEFAULT_MOBILE_THEME_ID || themeId === "material-you"
    ? appearance
    : `${themeId}-${appearance}`;
}
