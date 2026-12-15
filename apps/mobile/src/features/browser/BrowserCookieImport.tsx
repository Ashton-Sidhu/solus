import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import IconBrandChrome from "@tabler/icons-react-native/IconBrandChrome";
import IconBrandFirefox from "@tabler/icons-react-native/IconBrandFirefox";
import IconBrandSafari from "@tabler/icons-react-native/IconBrandSafari";
import { useListened } from "@solus-mobile/app/app-context";
import type { BrowserPage } from "@solus/contracts/browser-types";
import {
  blockedSourceDetail,
  cookieCount,
  importSummary,
  offersCookieImport,
  partitionSources,
  sourceDetail,
  type AccessStep,
  type ImportSummary,
} from "@solus/client-core/browser-cookies";
import { AppText } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { solus } from "../../runtime";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const browserIcons = { chrome: IconBrandChrome, firefox: IconBrandFirefox, safari: IconBrandSafari };
type CookieImport = Awaited<ReturnType<typeof solus.browser.prepareCookieImport>>;

interface Props {
  hostId: string;
  page: BrowserPage;
  dismiss: () => void;
}

export function BrowserCookieImport(props: Props) {
  const scope = useListened(solus.account.changes, solus.sessionCache.scope);
  const generation = useListened(solus.connections.changes, () =>
    solus.connections.existing(props.hostId)?.state.sessionGeneration,
  );
  const { browserPageId, profileId } = props.page;
  return <CookieSheet key={JSON.stringify([scope, props.hostId, generation, browserPageId, profileId])} {...props} />;
}

function CookieSheet({ hostId, page, dismiss }: Props) {
  const { themeVariables } = useAppearancePreferences();
  const [target] = useState(page);
  const [picker, setPicker] = useState<CookieImport>();
  const [chosenId, setChosenId] = useState<string>();
  const [access, setAccess] = useState<{ id: string; step: AccessStep }>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ImportSummary>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setPicker(undefined);
    setChosenId(undefined);
    setFailure(undefined);
    void solus.browser.prepareCookieImport(hostId, target).then(
      (result) => { if (current) setPicker(result); },
      (error: Error) => { if (current) setFailure(error.message); },
    );
    return () => { current = false; };
  }, [hostId, target, revision]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await action();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not import cookies.");
    } finally {
      setBusy(false);
    }
  }

  const scan = picker?.scan;
  const sources = partitionSources(scan?.sources ?? []);
  const chosen = sources.available.find(source => source.id === chosenId);
  const hasCookies = scan && offersCookieImport(scan);

  function actions() {
    if (outcome || (!picker && !failure)) return null;
    if (!picker || !hasCookies) {
      return <ControlPill variant="pill" label="Scan again" disabled={busy} onPress={() => setRevision(value => value + 1)} />;
    }
    return (
      <ControlPill
        variant="primary"
        label={busy ? "Working…" : chosen ? "Import " + cookieCount(chosen.importable) : "Import cookies"}
        disabled={!chosen || busy}
        onPress={() => {
          if (!chosen) return;
          void run(async () => setOutcome(importSummary(await picker.importCookies(chosen.id))));
        }}
      />
    );
  }

  return (
    <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={dismiss}>
      <SafeAreaView style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}>
        <View className="flex-row items-center justify-between gap-3 px-5 py-3">
          <AppText accessibilityRole="header" className="flex-1 text-xl font-semibold">Import cookies</AppText>
          <ControlPill variant="pill" label={outcome ? "Done" : "Cancel"} onPress={dismiss} disabled={busy} />
        </View>
        <ScrollView contentContainerClassName="gap-3 px-5 pb-6">
          {outcome ? (
            <View accessibilityLiveRegion="polite" className="gap-2">
              <AppText className="font-medium">{outcome.headline}</AppText>
              {outcome.detail && <AppText>{outcome.detail}</AppText>}
              {outcome.imported > 0 && <AppText>Reload open pages to use the new cookies.</AppText>}
            </View>
          ) : !picker ? (
            !failure && <AppText className="text-muted">Looking for browsers on the host…</AppText>
          ) : !picker.scan.supported || !picker.scan.sources.length ? (
            <AppText>{picker.scan.unavailable ?? "No browser profiles found on this host."}</AppText>
          ) : (
            <>
              <AppText>Copy cookies from the host to <AppText className="font-medium">{picker.profileName}</AppText> in Solus.</AppText>
              {sources.available.map(source => {
                const Icon = browserIcons[source.browser];
                const selected = source.id === chosenId;
                const disabled = busy || !source.importable;
                return (
                  <Pressable
                    key={source.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected, disabled }}
                    disabled={disabled}
                    onPress={() => { setChosenId(source.id); setFailure(undefined); }}
                    className={`flex-row items-center gap-3 rounded-2xl border p-4 active:opacity-70 ${selected ? "border-primary bg-subtle" : "border-border"}`}
                  >
                    <Icon size={28} color={themeVariables["--color-foreground"]} />
                    <View className="flex-1 gap-1">
                      <AppText className="font-medium">{source.label}</AppText>
                      <AppText className="text-sm text-muted">{sourceDetail(source)}</AppText>
                      {source.unlockPrompt && source.importable > 0 && <AppText className="text-sm text-muted">{source.unlockPrompt}</AppText>}
                    </View>
                    <View className={`size-5 rounded-full ${selected ? "border-[6px] border-primary" : "border border-foreground-muted"}`} />
                  </Pressable>
                );
              })}
              {sources.blocked.map(source => {
                const step = access?.id === source.id ? access.step : "idle";
                return (
                  <View key={source.id} className="gap-2 rounded-2xl bg-subtle p-4">
                    <AppText className="font-medium">{source.label}</AppText>
                    <AppText className="text-sm text-muted">{blockedSourceDetail(source, step)}</AppText>
                    {source.canRequestAccess && (
                      <ControlPill
                        variant="pill"
                        label={step === "idle" ? "Open Settings on host" : "Check again"}
                        disabled={busy}
                        onPress={() => void run(async () => {
                          if (step === "idle") await picker.requestAccess(source.id);
                          else setRevision(value => value + 1);
                          setAccess({ id: source.id, step: step === "idle" ? "requested" : "rechecked" });
                        })}
                      />
                    )}
                  </View>
                );
              })}
              {hasCookies && (
                <AppText className="text-sm text-muted">
                  Agents using {picker.profileName} can access sites where you’re signed in. Clear the profile’s browser data to remove the cookies.
                </AppText>
              )}
            </>
          )}
          {failure && <AppText accessibilityRole="alert" className="text-danger">{failure}</AppText>}
          {actions()}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
