import { solus } from "../../../runtime";
import { createContext, use, useMemo, type ReactNode } from "react";
import { AppState, Platform, useColorScheme } from "react-native";

import { manufacturer } from "expo-device";
import {
  resolveAndroidNavigationStyle,
  type AndroidNavigationStyle,
} from "../../../lib/androidNavigationStyle";

import { useListened } from "@solus-mobile/app/app-context";
import {
  androidNavigationStylePreference,
  baseFontSizePreference,
  codeFontSizePreference,
  codeWordBreakPreference,
  fontIdPreference,
  mathRenderingEnabledPreference,
  monoFontIdPreference,
  terminalFontSizePreference,
  themeIdsPreference,
  themeModePreference,
} from "@solus-mobile/features/preferences/device-preference-fields";
import { Listeners } from "@solus-mobile/lib/listeners";

import { ScopedTheme, ScopedVariables, Uniwind } from "uniwind";

import {
  resolveAppearance,
  resolveAppearancePreferences,
  resolveTextScaleVariables,
  type ResolvedAppearance,
} from "../../../lib/appearancePreferences";
import {
  MOBILE_FONT_FAMILIES,
  MOBILE_MONO_FONT_FAMILIES,
  resolveFontFamilyVariables,
  resolveMobileFontId,
  resolveMobileMonoFontId,
  type MobileFontFamilies,
  type MobileFontId,
  type MobileMonoFontId,
} from "../../../lib/fontFamilies";
import {
  isSystemColorsAvailable,
  readSystemColorPalettes,
  type MaterialYouPalettes,
} from "../../../lib/materialYouPalette";
import { materialYouPaletteToMobileThemeVariables } from "../../../lib/materialYouTheme";
import { getMobileThemeRuntimeVariables } from "../../../lib/mobileThemeVariables";
import type { MobileThemeVariables } from "../../../lib/mobileTheme";
import {
  resolveMobileThemeIds,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
} from "../../../lib/mobileTheme";
import {
  UNIWIND_THEME_NAMES,
  getMobileUniwindThemeName,
} from "../../../lib/mobileThemeRuntime";

interface AppearancePreferencesContextValue {
  readonly appearance: ResolvedAppearance;
  readonly themeId: MobileThemeId;
  readonly themeIds: MobileThemeIds;
  readonly themeMode: MobileThemeMode;
  readonly androidNavigationStyle: AndroidNavigationStyle;
  readonly setAndroidNavigationStyle: (value: AndroidNavigationStyle) => void;
  readonly themeAppearance: MobileThemeAppearance;
  readonly systemColorsAvailable: boolean;
  readonly systemColorsActive: boolean;
  readonly themeVariables: MobileThemeVariables;
  readonly themeVariablesByAppearance: Readonly<
    Record<MobileThemeAppearance, MobileThemeVariables>
  >;
  readonly systemColorPalettes: ReturnType<typeof readSystemColorPalettes>;
  readonly isReady: boolean;
  readonly setThemeIdForAppearance: (
    appearance: MobileThemeAppearance,
    value: MobileThemeId,
  ) => void;
  readonly setThemeIdForBothAppearances: (value: MobileThemeId) => void;
  readonly setThemeMode: (value: MobileThemeMode) => void;
  readonly setBaseFontSize: (value: number) => void;
  readonly fontId: MobileFontId;
  readonly fontFamilies: MobileFontFamilies;
  readonly setFontId: (value: MobileFontId) => void;
  readonly monoFontId: MobileMonoFontId;
  readonly monoFontFamily: string;
  readonly setMonoFontId: (value: MobileMonoFontId) => void;
  readonly setTerminalFontSize: (value: number | null) => void;
  readonly setCodeFontSize: (value: number | null) => void;
  readonly setCodeWordBreak: (value: boolean) => void;
  readonly mathRenderingEnabled: boolean;
  readonly setMathRenderingEnabled: (value: boolean) => void;
}

const AppearancePreferencesContext = createContext<AppearancePreferencesContextValue | null>(null);

function readStoredAppearance() {
  const preferences = solus.devicePreferences;
  return {
    themeIds: preferences.get(themeIdsPreference),
    themeMode: preferences.get(themeModePreference) ?? "system",
    androidNavigationStyle: preferences.get(androidNavigationStylePreference),
    baseFontSize: preferences.get(baseFontSizePreference),
    fontId: preferences.get(fontIdPreference),
    monoFontId: preferences.get(monoFontIdPreference),
    terminalFontSize: preferences.get(terminalFontSizePreference),
    codeFontSize: preferences.get(codeFontSizePreference),
    codeWordBreak: preferences.get(codeWordBreakPreference),
    mathRenderingEnabled: preferences.get(mathRenderingEnabledPreference),
  };
}

type StoredAppearance = ReturnType<typeof readStoredAppearance>;

let shownStoredAppearance: StoredAppearance | null = null;

function storedAppearance(): StoredAppearance {
  const next = readStoredAppearance();
  const shown = shownStoredAppearance;
  if (
    shown !== null &&
    shown.themeIds === next.themeIds &&
    shown.themeMode === next.themeMode &&
    shown.androidNavigationStyle === next.androidNavigationStyle &&
    shown.baseFontSize === next.baseFontSize &&
    shown.fontId === next.fontId &&
    shown.monoFontId === next.monoFontId &&
    shown.terminalFontSize === next.terminalFontSize &&
    shown.codeFontSize === next.codeFontSize &&
    shown.codeWordBreak === next.codeWordBreak &&
    shown.mathRenderingEnabled === next.mathRenderingEnabled
  )
    return shown;
  shownStoredAppearance = next;
  return next;
}

function storedThemeIds(saved: StoredAppearance["themeIds"]): MobileThemeIds {
  return resolveMobileThemeIds({ lightThemeId: saved?.light, darkThemeId: saved?.dark });
}

const systemColorPaletteChanges = new Listeners();
let systemColorPalettes: MaterialYouPalettes | null = readSystemColorPalettes();

function refreshSystemColorPalettes() {
  const next = readSystemColorPalettes();
  if (JSON.stringify(systemColorPalettes) === JSON.stringify(next)) return;
  systemColorPalettes = next;
  systemColorPaletteChanges.notify();
}

function resolveThemeVariablesByAppearance(
  themeIds: MobileThemeIds,
  palettes: MaterialYouPalettes | null,
): Readonly<Record<MobileThemeAppearance, MobileThemeVariables>> {
  const resolve = (appearance: MobileThemeAppearance) => {
    const base = getMobileThemeRuntimeVariables(themeIds[appearance], appearance, Platform.OS);
    return themeIds[appearance] === "material-you" && palettes
      ? materialYouPaletteToMobileThemeVariables(palettes[appearance], appearance, base)
      : base;
  };
  return { light: resolve("light"), dark: resolve("dark") };
}

function applyTextPreferences() {
  const stored = storedAppearance();
  const variables = {
    ...resolveTextScaleVariables(resolveAppearancePreferences(stored).baseFontSize),
    ...resolveFontFamilyVariables(
      resolveMobileFontId(stored.fontId),
      resolveMobileMonoFontId(stored.monoFontId),
    ),
  };
  for (const themeName of UNIWIND_THEME_NAMES) {
    Uniwind.updateCSSVariables(themeName, variables);
  }
}

export function installAppearanceRuntime(): () => void {
  applyTextPreferences();
  const stops = [baseFontSizePreference, fontIdPreference, monoFontIdPreference].map(
    (field) => solus.devicePreferences.subscribe(field.key, applyTextPreferences),
  );
  if (isSystemColorsAvailable) {
    const active = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshSystemColorPalettes();
    });
    const focus = AppState.addEventListener("focus", refreshSystemColorPalettes);
    stops.push(
      () => active.remove(),
      () => focus.remove(),
    );
  }
  return () => {
    for (const stop of stops) stop();
  };
}

export function AppearancePreferencesProvider(props: { readonly children: ReactNode }) {
  const storedPreferences = useListened(solus.devicePreferences.changes, storedAppearance);
  const systemColorScheme = useColorScheme() === "dark" ? "dark" : "light";
  const preferences = useMemo(
    () => resolveAppearancePreferences(storedPreferences),
    [storedPreferences],
  );
  const androidNavigationStyle = resolveAndroidNavigationStyle(
    storedPreferences.androidNavigationStyle,
    manufacturer,
    process.env.EXPO_PUBLIC_T3_FLOATING_TABS === "1",
  );
  const { themeMode } = storedPreferences;
  const themeAppearance = themeMode === "system" ? systemColorScheme : themeMode;
  const themeIds = useMemo(
    () => storedThemeIds(storedPreferences.themeIds),
    [storedPreferences.themeIds],
  );
  const themeId = themeIds[themeAppearance];
  const systemColorsActive = themeId === "material-you" && isSystemColorsAvailable;
  const palettes = useListened(systemColorPaletteChanges, () => systemColorPalettes);
  const themeVariablesByAppearance = resolveThemeVariablesByAppearance(themeIds, palettes);
  const themeVariables = themeVariablesByAppearance[themeAppearance];
  const activeThemeName = getMobileUniwindThemeName(themeId, themeAppearance);
  const { baseFontSize, codeFontSize, codeWordBreak, terminalFontSize } = preferences;
  const appearance = useMemo(
    () => resolveAppearance({ baseFontSize, codeFontSize, codeWordBreak, terminalFontSize }),
    [baseFontSize, codeFontSize, codeWordBreak, terminalFontSize],
  );
  const setThemeIdForAppearance = (appearance: MobileThemeAppearance, value: MobileThemeId) => {
    const selected = storedThemeIds(solus.devicePreferences.get(themeIdsPreference));
    solus.devicePreferences.set(themeIdsPreference, { ...selected, [appearance]: value });
  };

  const setThemeIdForBothAppearances = (value: MobileThemeId) => {
    solus.devicePreferences.set(themeIdsPreference, { light: value, dark: value });
  };

  const setThemeMode = (value: MobileThemeMode) =>
    solus.devicePreferences.set(themeModePreference, value);

  const setAndroidNavigationStyle = (value: AndroidNavigationStyle) =>
    solus.devicePreferences.set(androidNavigationStylePreference, value);

  const setBaseFontSize = (value: number) =>
    solus.devicePreferences.set(baseFontSizePreference, value);

  const fontId = resolveMobileFontId(storedPreferences.fontId);
  const setFontId = (value: MobileFontId) =>
    solus.devicePreferences.set(fontIdPreference, value);

  const monoFontId = resolveMobileMonoFontId(storedPreferences.monoFontId);
  const setMonoFontId = (value: MobileMonoFontId) =>
    solus.devicePreferences.set(monoFontIdPreference, value);

  const setTerminalFontSize = (value: number | null) => {
    solus.devicePreferences.set(terminalFontSizePreference, value);
  };

  const setCodeFontSize = (value: number | null) => {
    solus.devicePreferences.set(codeFontSizePreference, value);
  };

  const setCodeWordBreak = (value: boolean) => {
    solus.devicePreferences.set(codeWordBreakPreference, value);
  };

  const mathRenderingEnabled = storedPreferences.mathRenderingEnabled === true;
  const setMathRenderingEnabled = (value: boolean) =>
    solus.devicePreferences.set(mathRenderingEnabledPreference, value);

  const value = useMemo(
    (): AppearancePreferencesContextValue => ({
      appearance,
      themeId,
      themeIds,
      themeMode,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      themeAppearance,
      systemColorsAvailable: isSystemColorsAvailable,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      systemColorPalettes: palettes,
      isReady: true,
      setThemeIdForAppearance,
      setThemeIdForBothAppearances,
      setThemeMode,
      setBaseFontSize,
      fontId,
      fontFamilies: MOBILE_FONT_FAMILIES[fontId],
      setFontId,
      monoFontId,
      monoFontFamily: MOBILE_MONO_FONT_FAMILIES[monoFontId],
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      mathRenderingEnabled,
      setMathRenderingEnabled,
    }),
    [
      appearance,
      themeId,
      themeIds,
      themeMode,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      themeAppearance,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      palettes,
      setThemeIdForAppearance,
      setThemeIdForBothAppearances,
      setThemeMode,
      setBaseFontSize,
      fontId,
      setFontId,
      monoFontId,
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      mathRenderingEnabled,
      setMathRenderingEnabled,
    ],
  );

  return (
    <AppearancePreferencesContext.Provider value={value}>
      <ScopedTheme theme={activeThemeName}>
        <ScopedVariables variables={themeVariables}>{props.children}</ScopedVariables>
      </ScopedTheme>
    </AppearancePreferencesContext.Provider>
  );
}

export function useAppearancePreferences(): AppearancePreferencesContextValue {
  const context = use(AppearancePreferencesContext);
  if (!context) {
    throw new Error("useAppearancePreferences must be used within AppearancePreferencesProvider");
  }
  return context;
}

export function useAndroidFloatingTabs() {
  const { androidNavigationStyle } = useAppearancePreferences();
  return Platform.OS === "android" && androidNavigationStyle === "one-ui";
}
