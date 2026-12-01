import {
  syntaxThemeSetting,
  type SyntaxAppearance,
  type SyntaxTheme,
} from "@solus/contracts/syntax-theme";
import type { PersonalSettings } from "@solus/contracts/settings";
import { useSyncExternalStore } from "react";

import { solus } from "./runtime";

let lastSettings: PersonalSettings | undefined;
const themes = new Map<SyntaxAppearance, SyntaxTheme>();

function syntaxThemeOf(appearance: SyntaxAppearance) {
  const settings = solus.personal.current();
  if (settings !== lastSettings) {
    lastSettings = settings;
    // The settings store clones all of its values. An unrelated edit must
    // keep existing syntax caches and native diff token streams warm.
    for (const scheme of ["light", "dark"] as const) {
      const theme = settings[syntaxThemeSetting(scheme)];
      if (!theme) themes.delete(scheme);
      else if (JSON.stringify(theme) !== JSON.stringify(themes.get(scheme))) themes.set(scheme, theme);
    }
  }
  return themes.get(appearance) ?? null;
}

export function useSyntaxTheme(appearance: SyntaxAppearance) {
  return useSyncExternalStore(solus.personal.changes.subscribe, () => syntaxThemeOf(appearance));
}
