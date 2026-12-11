import { useMemo } from "react";

import { resolveNativeMarkdownTypography } from "../../../lib/appearancePreferences";
import { flattenThemeColor, themeColorWithContrast } from "../../../lib/mobileTheme";
import { useUniwindTheme } from "../../../lib/useUniwindTheme";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import type { MessageMarkdownStyles } from "./message-environment";

export function useMarkdownStyles(): MessageMarkdownStyles {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const theme = useUniwindTheme();
  const { baseFontSize } = appearance;
  const regularFontFamily = fontFamilies.regular;
  const boldFontFamily = fontFamilies.bold;
  return useMemo(() => {
    const typography = resolveNativeMarkdownTypography(baseFontSize);
    const contextChipBorderColor = flattenThemeColor(
      theme["--color-border"],
      theme["--color-user-bubble"],
    );
    const userBodyColor = theme["--color-user-bubble-foreground"];
    const shared = {
      contextChipBorderColor,
      fontSize: typography.fontSize,
      lineHeight: typography.lineHeight,
      headingFontSizes: typography.headingFontSizes,
      fontFamily: regularFontFamily,
      headingFontFamily: boldFontFamily,
      boldFontFamily,
      monoFontFamily,
    };
    return {
      user: {
        nativeTextStyle: {
          ...shared,
          color: userBodyColor,
          strongColor: userBodyColor,
          mutedColor: userBodyColor,
          linkColor: themeColorWithContrast(theme["--color-md-link"], theme["--color-user-bubble"]),
          inlineCodeColor: theme["--color-user-bubble-foreground-muted"],
          codeColor: theme["--color-md-user-code-text"],
          codeBackgroundColor: theme["--color-md-user-code-bg"],
          codeBlockBackgroundColor: theme["--color-md-user-fence-bg"],
          fileTextColor: userBodyColor,
          quoteMarkerColor: userBodyColor,
          dividerColor: userBodyColor,
        },
      },
      assistant: {
        nativeTextStyle: {
          ...shared,
          color: theme["--color-md-body"],
          strongColor: theme["--color-md-strong"],
          mutedColor: theme["--color-md-body"],
          linkColor: theme["--color-md-link"],
          inlineCodeColor: theme["--color-foreground-secondary"],
          codeColor: theme["--color-md-code-text"],
          codeBackgroundColor: theme["--color-md-code-bg"],
          codeBlockBackgroundColor: theme["--color-md-code-bg"],
          fileTextColor: theme["--color-md-code-text"],
          quoteMarkerColor: theme["--color-md-blockquote-border"],
          dividerColor: theme["--color-md-hr"],
        },
      },
    };
  }, [theme, baseFontSize, regularFontFamily, boldFontFamily, monoFontFamily]);
}
