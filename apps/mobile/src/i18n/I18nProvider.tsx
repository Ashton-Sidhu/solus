import { resolveLocaleSelection } from "@solus-mobile/lib/client/locales";
import { GTProvider, initializeGT, useLocale } from "gt-react-native";
import { createContext, use, useDeferredValue, useEffect, useMemo, type ReactNode } from "react";
import { Platform, TurboModuleRegistry, View, type TurboModule } from "react-native";

import { languagePreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { solus } from "../runtime";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";
import { setActiveLocale } from "./messages";

const FormattingLocaleContext = createContext(DEFAULT_LOCALE);

export function useFormattingLocale(): string {
  return use(FormattingLocaleContext);
}


const PLURAL_RULES_LOCALE_DATA = {
  de: () => { require("@formatjs/intl-pluralrules/locale-data/de"); },
  es: () => { require("@formatjs/intl-pluralrules/locale-data/es"); },
  fr: () => { require("@formatjs/intl-pluralrules/locale-data/fr"); },
  ja: () => { require("@formatjs/intl-pluralrules/locale-data/ja"); },
  ko: () => { require("@formatjs/intl-pluralrules/locale-data/ko"); },
  "pt-BR": () => { require("@formatjs/intl-pluralrules/locale-data/pt"); },
  ru: () => { require("@formatjs/intl-pluralrules/locale-data/ru"); },
  sv: () => { require("@formatjs/intl-pluralrules/locale-data/sv"); },
  zh: () => { require("@formatjs/intl-pluralrules/locale-data/zh"); },
};

function isPluralRulesLocaleKey(locale: string): locale is keyof typeof PLURAL_RULES_LOCALE_DATA {
  return locale in PLURAL_RULES_LOCALE_DATA;
}

const CATALOGS: Readonly<Record<string, () => unknown>> = {
  es: () => require("./translations/es.json"),
  zh: () => require("./translations/zh.json"),
  "pt-BR": () => require("./translations/pt-BR.json"),
  fr: () => require("./translations/fr.json"),
  de: () => require("./translations/de.json"),
  ja: () => require("./translations/ja.json"),
  ko: () => require("./translations/ko.json"),
  ru: () => require("./translations/ru.json"),
  sv: () => require("./translations/sv.json"),
};

initializeGT({
  defaultLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  loadTranslations: async (locale: string) => {
    if ("Intl" in globalThis && "polyfilled" in Intl.PluralRules && isPluralRulesLocaleKey(locale)) {
      PLURAL_RULES_LOCALE_DATA[locale]();
    }
    return CATALOGS[locale]?.() ?? {};
  },
  cacheExpiryTime: null,
});


function readSystemLocales(): ReadonlyArray<string> {
  try {
    const locales =
      TurboModuleRegistry.get<{ getNativeLocales(): string[] } & TurboModule>(
        "GtReactNative",
      )?.getNativeLocales() ?? [];
    return Platform.OS === "ios" ? locales.slice(1) : locales;
  } catch {
    return [];
  }
}

export function useLanguagePreference(): string {
  return useDevicePreference(solus.devicePreferences, languagePreference) ?? DEFAULT_LOCALE;
}

export function I18nProvider(props: { readonly children: ReactNode }) {
  const { catalogLocale, formattingLocale } = resolveLocaleSelection(
    useLanguagePreference(),
    readSystemLocales(),
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  const selection = useDeferredValue(
    useMemo(() => ({ catalogLocale, formattingLocale }), [catalogLocale, formattingLocale]),
  );
  return (
    <GTProvider locale={selection.catalogLocale} fallback={<View className="flex-1 bg-screen" />}>
      <ActiveLocale />
      <FormattingLocaleContext value={selection.formattingLocale}>
        {props.children}
      </FormattingLocaleContext>
    </GTProvider>
  );
}

function ActiveLocale() {
  const locale = useLocale();
  useEffect(() => setActiveLocale(locale), [locale]);
  return null;
}
