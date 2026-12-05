const hasIntl = "Intl" in globalThis;

if (!hasIntl || !("getCanonicalLocales" in Intl)) {
  require("@formatjs/intl-getcanonicallocales/polyfill");
}
if (!hasIntl || !("Locale" in Intl)) {
  require("@formatjs/intl-locale/polyfill");
}
if (!hasIntl || !("DisplayNames" in Intl)) {
  require("@formatjs/intl-displaynames/polyfill");
  require("@formatjs/intl-displaynames/locale-data/en");
}
if (!hasIntl || !("PluralRules" in Intl)) {
  require("@formatjs/intl-pluralrules/polyfill");
  require("@formatjs/intl-pluralrules/locale-data/en");
}
