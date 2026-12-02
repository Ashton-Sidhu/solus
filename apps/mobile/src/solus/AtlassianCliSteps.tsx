import type {
  AtlassianCliInstallStep,
  AtlassianCliSetup,
  AtlassianCliSite,
  AtlassianCliSiteStep,
} from "@solus/contracts/atlassian-cli";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { ListChoiceRow } from "../components/ui/ListChoiceRow";
import { ListSection } from "../components/ui/ListSection";
import { Progress } from "../components/ui/Progress";
import { cn } from "../lib/cn";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import {
  downloadProgress,
  isSignInPage,
  setupStepRows,
  type SetupStepRow,
  siteHost,
  startsSignIn,
} from "./atlassian-cli-setup";
import { type SetupBusy, TextButton, Waiting } from "./AtlassianCliParts";
import { ApiTokenForm, SignInStep } from "./AtlassianCliSignIn";
import { MobileCallout } from "./UsageSettingsViews";
import type { AtlassianCli, AtlassianCliAction } from "./use-atlassian-cli";

/**
 * What the person's last tap in the sheet asked for, until the host's state
 * answers it (docs/plans/atlassian-cli-server.md §13.2 and §13.3).
 */
export interface SetupFlow {
  /** The install runs, or started, while the person is in the setup: the sign-in follows it. */
  continuesSetup: boolean;
  /** The next code is the direct result of a tap: the phone opens Atlassian by itself. */
  opensAtCode: boolean;
}


/**
 * The setup of the Atlassian CLI server in steps: Install, Sign in, Choose
 * site. The host owns each state; this shows it and sends the person's taps.
 * The phone has no page to choose the tools of an MCP server, so the setup
 * has no tools step here.
 */
export function AtlassianCliSteps(props: {
  readonly cli: AtlassianCli;
  readonly setup: AtlassianCliSetup;
  readonly hostName: string;
  readonly flowRef: RefObject<SetupFlow>;
  /** The person chose the API token as the sign-in method. The sheet keeps it across a reconnect. */
  readonly usesApiToken: boolean;
  readonly onUsesApiToken: (usesApiToken: boolean) => void;
  /** The code that the phone opened Atlassian for. */
  readonly openedCode: string | null;
  readonly onOpened: (userCode: string) => void;
}) {
  const { cli, setup, flowRef, usesApiToken } = props;
  const [busy, setBusy] = useState<SetupBusy>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (action: AtlassianCliAction) => {
    setBusy(action.action);
    setError(null);
    const failure = await cli.send(action);
    setBusy(null);
    setError(failure);
    return failure === null;
  };
  /** A tap whose direct result is a code: the phone opens Atlassian when the code arrives. */
  const askForCode = async (action: Extract<AtlassianCliAction, { action: "install" | "sign-in" }>) => {
    flowRef.current = { continuesSetup: action.action === "install", opensAtCode: true };
    if (!(await send(action))) flowRef.current.opensAtCode = false;
  };
  const openAtlassian = async (url: string, forCode: string) => {
    if (isSignInPage(url) && (await tryOpenExternalUrl(url, "provider-auth"))) {
      setError(null);
      props.onOpened(forCode);
    } else {
      setError("The phone could not open Atlassian. Copy the link and open it in a browser.");
    }
  };
  const cancel = () => {
    flowRef.current = { continuesSetup: false, opensAtCode: false };
    void send({ action: "cancel" });
  };

  const installState = setup.install.state;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a download that the person sees run continues to the sign-in, and its code is not the direct result of a tap
  useEffect(() => {
    if (installState === "downloading" || installState === "checking") {
      flowRef.current = { continuesSetup: true, opensAtCode: false };
    }
  }, [installState, flowRef]);

  const signInState = setup.signIn.state;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host does not start the sign-in after the install; the open setup sends it once
  useEffect(() => {
    if (usesApiToken || !startsSignIn(setup, flowRef.current.continuesSetup)) return;
    flowRef.current.continuesSetup = false;
    void send({ action: "sign-in" });
  }, [installState, signInState, usesApiToken]);

  const code = setup.signIn.state === "code" ? setup.signIn : null;
  const userCode = code?.userCode ?? null;
  const verificationUrl = code?.verificationUrl ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the sign-in page for a code that the person's tap asked for
  useEffect(() => {
    if (userCode === null || verificationUrl === null || !flowRef.current.opensAtCode) return;
    flowRef.current.opensAtCode = false;
    void openAtlassian(verificationUrl, userCode);
  }, [userCode, verificationUrl]);

  const switchToOAuth = () => {
    props.onUsesApiToken(false);
    setError(null);
    // A code that still waits is shown again; else a new sign-in starts.
    if (signInState === "waiting" || signInState === "failed") void askForCode({ action: "sign-in" });
  };
  const remove = () =>
    Dialog.confirm({
      title: "Remove the Atlassian CLI server?",
      message: `Agents on ${props.hostName} can no longer use it.`,
      confirmText: "Remove",
      destructive: true,
      onConfirm: () => {
        setBusy("remove");
        setError(null);
        void cli.remove().then((failure) => {
          setBusy(null);
          setError(failure);
        });
      },
    });

  const body = (row: SetupStepRow): ReactNode => {
    if (row.state !== "current" && row.state !== "failed") return null;
    if (row.key === "install") {
      return (
        <InstallStep
          step={setup.install}
          hostName={props.hostName}
          busy={busy}
          onInstall={() => void askForCode({ action: "install" })}
          onCancel={cancel}
        />
      );
    }
    if (row.key === "site") {
      return (
        <SiteStep
          step={setup.site}
          busy={busy}
          onChoose={(cloudId) => void send({ action: "choose-site", cloudId })}
          onReload={() => void send({ action: "reload-sites" })}
        />
      );
    }
    if (usesApiToken) {
      return (
        <ApiTokenForm
          isBusy={busy === "api-token" || setup.signIn.state === "finishing"}
          onSubmit={async (values) => {
            if (await send({ action: "api-token", ...values })) props.onUsesApiToken(false);
          }}
          onUseOAuth={switchToOAuth}
        />
      );
    }
    return (
      <SignInStep
        step={setup.signIn}
        busy={busy}
        isOpened={userCode !== null && props.openedCode === userCode}
        onSignIn={() => void askForCode({ action: "sign-in" })}
        onOpen={(url, forCode) => void openAtlassian(url, forCode)}
        onCancel={cancel}
        onUseApiToken={() => {
          setError(null);
          props.onUsesApiToken(true);
        }}
      />
    );
  };

  return (
    <View className="gap-5">
      {setupStepRows(setup).map((row) => (
        <StepRow
          key={row.key}
          row={row}
          title={
            row.key === "signIn" && usesApiToken && (row.state === "current" || row.state === "failed")
              ? "Sign in with an API token"
              : row.title
          }
        >
          {body(row)}
          {error && (row.state === "current" || row.state === "failed") ? (
            <AppText
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="text-sm text-danger-foreground"
            >
              {error}
            </AppText>
          ) : null}
        </StepRow>
      ))}
      <TextButton
        label="Remove the Atlassian CLI server"
        disabled={busy !== null}
        onPress={remove}
      />
    </View>
  );
}

const STEP_SYMBOLS = {
  done: { name: "checkmark.circle.fill", tint: "accent-icon", word: "done" },
  current: { name: "circle.inset.filled", tint: "accent-primary-text", word: "now" },
  failed: { name: "exclamationmark.circle", tint: "accent-danger-foreground", word: "needs your action" },
  next: { name: "circle", tint: "accent-icon-subtle", word: "next" },
} as const;

function StepRow(props: {
  readonly row: SetupStepRow;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const { row } = props;
  const symbol = STEP_SYMBOLS[row.state];
  return (
    <View className="flex-row gap-3">
      <View className="pt-0.5">
        <SymbolView name={symbol.name} size={18} tintColorClassName={symbol.tint} type="monochrome" />
      </View>
      <View className="min-w-0 flex-1 gap-3">
        <View
          accessible
          accessibilityLabel={[props.title, row.detail, symbol.word].filter(Boolean).join(", ")}
          className="gap-0.5"
        >
          <AppText
            className={cn(
              "text-base",
              row.state === "next" ? "text-foreground-muted" : "font-t3-medium text-foreground",
            )}
          >
            {props.title}
          </AppText>
          {row.detail ? (
            <AppText className="text-sm text-foreground-muted">{row.detail}</AppText>
          ) : null}
        </View>
        {props.children}
      </View>
    </View>
  );
}

function InstallStep(props: {
  readonly step: AtlassianCliInstallStep;
  readonly hostName: string;
  readonly busy: SetupBusy;
  readonly onInstall: () => void;
  readonly onCancel: () => void;
}) {
  const { step } = props;
  if (step.state === "waiting") {
    return (
      <>
        <AppText className="text-sm text-foreground-muted">
          Solus downloads Atlassian's CLI to {props.hostName}.
        </AppText>
        <Button
          label="Install"
          accessibilityLabel="Install the Atlassian CLI"
          tone="primary"
          loading={props.busy === "install"}
          onPress={props.onInstall}
        />
      </>
    );
  }
  if (step.state === "downloading") {
    const progress = downloadProgress(step);
    return (
      <>
        <View className="gap-1.5">
          {progress.fraction !== null ? (
            <Progress value={progress.fraction} label="Download of the Atlassian CLI" />
          ) : null}
          <View className="flex-row justify-between gap-3">
            <AppText className="text-sm tabular-nums text-foreground-muted">{progress.text}</AppText>
            {progress.percentText ? (
              <AppText
                accessibilityElementsHidden
                importantForAccessibility="no"
                className="text-sm tabular-nums text-foreground-muted"
              >
                {progress.percentText}
              </AppText>
            ) : null}
          </View>
        </View>
        <Button
          label="Cancel"
          accessibilityLabel="Cancel the download"
          size="compact"
          disabled={props.busy === "cancel"}
          onPress={props.onCancel}
        />
      </>
    );
  }
  if (step.state === "checking") return <Waiting text="Checking the download" />;
  if (step.state === "failed") {
    return (
      <>
        <MobileCallout kind="caution" label="Error">
          <AppText className="text-sm text-foreground">{step.message}</AppText>
        </MobileCallout>
        {/* A platform that Atlassian has no build for cannot install on a second try. */}
        {step.reason !== "unsupported" ? (
          <Button
            label="Try again"
            accessibilityLabel="Try the install again"
            tone="primary"
            loading={props.busy === "install"}
            onPress={props.onInstall}
          />
        ) : null}
      </>
    );
  }
  return null;
}

function SiteStep(props: {
  readonly step: AtlassianCliSiteStep;
  readonly busy: SetupBusy;
  readonly onChoose: (cloudId: string) => void;
  readonly onReload: () => void;
}) {
  const { step } = props;
  if (step.state === "choosing") {
    return (
      <SiteList
        sites={step.sites}
        isBusy={props.busy === "choose-site"}
        onChoose={props.onChoose}
      />
    );
  }
  if (step.state === "failed") {
    return (
      <>
        <MobileCallout kind="caution" label="Error">
          <AppText className="text-sm text-foreground">{step.message}</AppText>
        </MobileCallout>
        <Button
          label="Try again"
          accessibilityLabel="Read the sites again"
          tone="primary"
          loading={props.busy === "reload-sites"}
          onPress={props.onReload}
        />
      </>
    );
  }
  // `waiting` shows for a moment between the sign-in and the read of the sites.
  return <Waiting text="Reading your sites" />;
}

/**
 * The sites of the account: the person picks one, then the action sends it.
 * In the setup the action is Continue; for a change of the site of a complete
 * connection it is Save, and the list starts on the current site.
 */
export function SiteList(props: {
  readonly sites: readonly AtlassianCliSite[];
  readonly isBusy: boolean;
  readonly onChoose: (cloudId: string) => void;
  readonly currentCloudId?: string;
  readonly actionLabel?: string;
}) {
  const [picked, setPicked] = useState(props.currentCloudId ?? props.sites[0]?.cloudId ?? null);
  return (
    <>
      <AppText className="text-sm text-foreground-muted">
        {`Your account has ${props.sites.length} ${props.sites.length === 1 ? "site" : "sites"}. Agents use the site that you choose unless they name another.`}
      </AppText>
      <View accessibilityRole="radiogroup" accessibilityLabel="Atlassian site">
        <ListSection>
          {props.sites.map((site, index) => (
            <ListChoiceRow
              key={site.cloudId}
              label={siteHost(site)}
              description={site.name}
              selected={site.cloudId === picked}
              separated={index > 0}
              disabled={props.isBusy}
              onPress={() => setPicked(site.cloudId)}
            />
          ))}
        </ListSection>
      </View>
      <Button
        label={props.actionLabel ?? "Continue"}
        accessibilityLabel="Use the chosen site"
        tone="primary"
        fullWidth
        loading={props.isBusy}
        disabled={picked === null}
        onPress={() => {
          if (picked !== null) props.onChoose(picked);
        }}
      />
    </>
  );
}

