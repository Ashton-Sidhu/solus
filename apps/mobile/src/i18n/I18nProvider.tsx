import { resolveLocaleSelection } from "@t3tools/client-runtime/locales";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { GTProvider, initializeGT, useLocale } from "gt-react-native";
import { createContext, use, useDeferredValue, useEffect, useMemo, type ReactNode } from "react";
import { Platform, TurboModuleRegistry, View, type TurboModule } from "react-native";

import { mobilePreferencesAtom } from "../state/preferences";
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
  const preferences = useAtomValue(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.language ?? DEFAULT_LOCALE)
    : DEFAULT_LOCALE;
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- call-time m() outside React reads the committed locale, whose catalog GT has loaded
  useEffect(() => setActiveLocale(locale), [locale]);
  return null;
}
