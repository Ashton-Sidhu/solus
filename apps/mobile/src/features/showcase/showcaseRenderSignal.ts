import type { MobileThemeId } from "../../lib/mobileTheme";

export function reportShowcaseSceneRendered(_signal: {
  readonly scene: "review";
  readonly themeId: MobileThemeId;
}): void {}
