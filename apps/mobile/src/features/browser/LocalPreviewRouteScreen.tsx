import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { normalizePreviewUrl } from "@t3tools/shared/preview";
import { msg, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { m } from "../../i18n/messages";

import { solus } from "../../solus/runtime";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
import { localPreviewUrlForDevice } from "./browserTabs";
import { TunnelWebView, type TunnelNavigation, type TunnelWebViewRef } from "./TunnelWebView";

type LocalPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly url: string;
}>;

export function LocalPreviewRouteScreen({ route }: LocalPreviewRouteScreenProps) {
  const navigation = useNavigation();
  return (
    <LocalPreviewScreen
      environmentId={EnvironmentId.make(route.params.environmentId)}
      url={route.params.url}
      onClose={() => navigation.goBack()}
    />
  );
}

export function LocalPreviewScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly url: string;
  readonly onClose: () => void;
  readonly onMaximize?: (url: string) => void;
}) {
  const { environmentId, onMaximize } = props;
  const gt = useGT();
  const initialUrl = forDevice(props.url);
  const environmentLabel =
    solus.registry.host(environmentId)?.label ??
    gt("the environment", { $context: "stands in for an environment name in a sentence" });
  const { themeVariables } = useAppearancePreferences();

  const webView = useRef<TunnelWebViewRef>(null);
  const [requested, setRequested] = useState(initialUrl);
  const [page, setPage] = useState<TunnelNavigation | null>(null);
  const [failed, setFailed] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [debug, setDebug] = useState<string | undefined>(undefined);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  const current = (!failed && page?.url) || requested;

  const open = (value: string) => {
    const normalized = normalizedOrNull(value);
    const next = normalized === null ? null : forDevice(normalized);
    if (!next) {
      Dialog.alert(m(msg("Could not open this address")), m(msg("Enter an http or https URL.")));
      return;
    }
    setFailed(false);
    setRequested(next);
    void webView.current?.loadUrl(next);
  };
  const retry = () => {
    setFailed(false);
    void webView.current?.reload();
  };
  const back = () => void webView.current?.goBack();
  const canGoBack = page?.canGoBack ?? false;
  const pageColor = failed || unsupported !== null ? null : page?.pageColor || null;

  return (
    <SafeAreaView
      edges={onMaximize ? [] : ["left", "right"]}
      style={{ flex: 1, backgroundColor: pageColor ?? themeVariables["--color-sheet-solid"] }}
    >
      <BrowserChrome
        scrollsUnderBar
        inPane={onMaximize !== undefined}
        holdExpanded={failed}
        bar={{
          url: current,
          editable: true,
          canGoBack,
          onClose: props.onClose,
          onBack: back,
          onReload: retry,
          onSubmit: open,
          onMaximize: onMaximize ? () => onMaximize(current) : undefined,
          pageColor,
        }}
      >
        {({ topInset, onScrollDirection }) => (
          <>
            <TunnelWebView
              key={environmentId}
              ref={webView}
              className="flex-1"
              environmentId={environmentId}
              url={initialUrl}
              topInset={topInset}
              onNavigationChange={(next) => {
                if (next.loading) setFailed(false);
                setPage(next);
              }}
              onScrollDirection={onScrollDirection}
              onAccess={(available) => setDisconnected(!available)}
              onLoadError={(failure) => {
                if (failure.unsupported) return setUnsupported(failure.description);
                if (failure.url) setRequested(failure.url);
                setDebug(failure.debug);
                if (failure.cause) setDisconnected(failure.cause === "environment");
                setOutdated(failure.cause === "outdated");
                setFailed(true);
              }}
            />
            {unsupported !== null ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={gt("This device can't open localhost pages")}
                    detail={gt("{reason} You can still use the streamed browser for this tab.", {
                      reason: unsupported,
                    })}
                  />
                </View>
              </View>
            ) : failed ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={
                      outdated
                        ? gt("Update Solus on {environment}", { environment: environmentLabel })
                        : disconnected
                          ? gt("Not connected to {environment}", { environment: environmentLabel })
                          : gt("Can't reach {host}", { host: hostOf(current) })
                    }
                    detail={
                      outdated
                        ? gt(
                            "{environment} runs a version of Solus that can't open its localhost pages on this device. Update it there, then try again.",
                            { environment: environmentLabel },
                          )
                        : disconnected
                          ? gt(
                              "Pages on {environment}’s localhost load through its connection. Try again once it reconnects.",
                              { environment: environmentLabel },
                            )
                          : gt(
                              "Nothing is listening on port {port} on {environment}. Start the server there, then try again.",
                              { port: portOf(current), environment: environmentLabel },
                            )
                    }
                    actionLabel={gt("Try again")}
                    onAction={retry}
                  />
                  {debug ? (
                    <AppText
                      selectable
                      className="px-6 text-center font-mono text-xs text-foreground-muted"
                    >
                      {debug}
                    </AppText>
                  ) : null}
                </View>
              </View>
            ) : null}
          </>
        )}
      </BrowserChrome>
    </SafeAreaView>
  );
}

function portOf(value: string): string {
  try {
    const url = new URL(value);
    return url.port || (url.protocol === "https:" ? "443" : "80");
  } catch {
    return "?";
  }
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

function forDevice(url: string): string {
  return localPreviewUrlForDevice(url) ?? "";
}

function normalizedOrNull(value: string): string | null {
  try {
    return normalizePreviewUrl(value);
  } catch {
    return null;
  }
}
