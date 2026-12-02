import { useIsFocused } from "@react-navigation/native";
import { ATLASSIAN_API_TOKEN_URL } from "@solus/contracts/atlassian";
import type { AtlassianCliSignInStep } from "@solus/contracts/atlassian-cli";
import * as Clipboard from "expo-clipboard";
import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { SecretTextInput } from "../components/ui/SecretTextInput";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import { apiTokenValues, type ApiTokenDraft, secondsLeft, timeLeftText } from "./atlassian-cli-setup";
import { type SetupBusy, TextButton, Waiting } from "./AtlassianCliParts";
import { MobileCallout } from "./UsageSettingsViews";

/** The sign-in step with OAuth: the code, its time left, and the ways to open Atlassian. */
export function SignInStep(props: {
  readonly step: AtlassianCliSignInStep;
  readonly busy: SetupBusy;
  /** The phone opened Atlassian for the code that shows. */
  readonly isOpened: boolean;
  readonly onSignIn: () => void;
  readonly onOpen: (url: string, forCode: string) => void;
  readonly onCancel: () => void;
  readonly onUseApiToken: () => void;
}) {
  const { step } = props;
  const isStarting = props.busy === "sign-in";
  const apiTokenLink = (
    <TextButton label="Use an API token instead" onPress={props.onUseApiToken} />
  );
  if (step.state === "starting") {
    return (
      <>
        <Waiting text="Getting a code" />
        <Button
          label="Cancel"
          accessibilityLabel="Cancel the sign-in"
          size="compact"
          disabled={props.busy === "cancel"}
          onPress={props.onCancel}
        />
      </>
    );
  }
  if (step.state === "finishing") return <Waiting text="Finishing the sign-in" />;
  if (step.state === "code") {
    const { userCode, verificationUrl } = step;
    return (
      <>
        <AppText className="text-sm text-foreground-muted">
          {props.isOpened
            ? "Solus opened Atlassian in your browser. Make sure that it shows this code, then approve."
            : "Open Atlassian in your browser. Make sure that it shows this code, then approve."}
        </AppText>
        <View className="items-center rounded-2xl bg-card px-4 py-4">
          <AppText
            selectable
            accessibilityLabel={`Sign-in code ${userCode.split("").join(" ")}`}
            className="font-mono text-3xl tracking-[3px] text-foreground"
          >
            {userCode}
          </AppText>
        </View>
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <AppActivityIndicator colorClassName="accent-icon-muted" />
            <AppText className="shrink text-sm text-foreground-muted">Waiting for your approval</AppText>
          </View>
          <TimeLeft expiresAt={step.expiresAt} />
        </View>
        {props.isOpened ? null : (
          <Button
            label="Open Atlassian"
            accessibilityLabel="Open Atlassian in your browser"
            icon="arrow.up.right"
            tone="primary"
            fullWidth
            onPress={() => props.onOpen(verificationUrl, userCode)}
          />
        )}
        <View className="flex-row flex-wrap gap-2">
          {props.isOpened ? (
            <Button
              label="Open again"
              accessibilityLabel="Open Atlassian again"
              size="compact"
              onPress={() => props.onOpen(verificationUrl, userCode)}
            />
          ) : null}
          <CopyLinkButton url={verificationUrl} />
          <Button
            label="Cancel"
            accessibilityLabel="Cancel the sign-in"
            size="compact"
            disabled={props.busy === "cancel"}
            onPress={props.onCancel}
          />
        </View>
        {apiTokenLink}
      </>
    );
  }
  if (step.state === "failed" && step.reason === "expired") {
    return (
      <>
        <MobileCallout kind="warning">
          <AppText className="text-sm text-foreground">{step.message}</AppText>
        </MobileCallout>
        <Button
          label="New code"
          accessibilityLabel="Get a new sign-in code"
          tone="primary"
          loading={isStarting}
          onPress={props.onSignIn}
        />
        {apiTokenLink}
      </>
    );
  }
  if (step.state === "failed" && step.reason !== "cancelled") {
    return (
      <>
        <MobileCallout kind="caution" label="Error">
          <AppText className="text-sm text-foreground">{step.message}</AppText>
        </MobileCallout>
        <Button
          label="Try again"
          accessibilityLabel="Try the sign-in again"
          tone="primary"
          loading={isStarting}
          onPress={props.onSignIn}
        />
        {apiTokenLink}
      </>
    );
  }
  // The setup waits for the person: they opened it with the install done, or they cancelled the sign-in.
  return (
    <>
      <AppText className="text-sm text-foreground-muted">With a code at Atlassian.</AppText>
      <Button
        label="Sign in"
        accessibilityLabel="Sign in to Atlassian"
        tone="primary"
        loading={isStarting}
        onPress={props.onSignIn}
      />
      {apiTokenLink}
    </>
  );
}

/** The time left of a code. It counts once each second while its screen shows it, and stops at zero. */
function TimeLeft(props: { readonly expiresAt: string }) {
  const isFocused = useIsFocused();
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(props.expiresAt, now);
  const isCounting = isFocused && left > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-second countdown while a code works
  useEffect(() => {
    if (!isCounting) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isCounting, props.expiresAt]);
  return (
    <AppText className="text-sm tabular-nums text-foreground-muted">
      Expires in {timeLeftText(left)}
    </AppText>
  );
}

function CopyLinkButton(props: { readonly url: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button
      label={state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : "Copy link"}
      accessibilityLabel={
        state === "copied"
          ? "The sign-in link is copied"
          : state === "failed"
            ? "The sign-in link could not be copied"
            : "Copy the sign-in link"
      }
      size="compact"
      onPress={() =>
        void Clipboard.setStringAsync(props.url)
          .then((isCopied) => setState(isCopied ? "copied" : "failed"))
          .catch(() => setState("failed"))
      }
    />
  );
}

/** The sign-in step with an API token: the token, the email, and the site. */
export function ApiTokenForm(props: {
  readonly isBusy: boolean;
  readonly onSubmit: (values: ApiTokenDraft) => void;
  readonly onUseOAuth: () => void;
}) {
  const [draft, setDraft] = useState<ApiTokenDraft>({ token: "", email: "", site: "" });
  const submit = (token = draft.token) => {
    const values = apiTokenValues({ ...draft, token });
    if (values && !props.isBusy) props.onSubmit(values);
  };
  return (
    <>
      <AppText className="text-sm text-foreground-muted">
        Create an API token at Atlassian, copy it, and paste it here.
      </AppText>
      <Button
        label="Open the API tokens page"
        accessibilityLabel="Open the API tokens page of Atlassian"
        icon="arrow.up.right"
        size="compact"
        onPress={() => void tryOpenExternalUrl(ATLASSIAN_API_TOKEN_URL, "provider-auth")}
      />
      <View className="gap-3">
        <Field label="API token">
          <SecretTextInput
            accessibilityLabel="API token"
            placeholder="Paste the token"
            value={draft.token}
            onChangeText={(token) => setDraft((current) => ({ ...current, token }))}
            onSubmitEditing={submit}
            editable={!props.isBusy}
          />
        </Field>
        <Field label="Email">
          <AppTextInput
            accessibilityLabel="Email of your Atlassian account"
            placeholder="you@example.com"
            value={draft.email}
            onChangeText={(email) => setDraft((current) => ({ ...current, email }))}
            editable={!props.isBusy}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="next"
          />
        </Field>
        <Field label="Site">
          <AppTextInput
            accessibilityLabel="Atlassian site"
            placeholder="acme.atlassian.net"
            value={draft.site}
            onChangeText={(site) => setDraft((current) => ({ ...current, site }))}
            editable={!props.isBusy}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={() => submit()}
          />
        </Field>
      </View>
      <Button
        label="Connect"
        accessibilityLabel="Connect with the API token"
        tone="primary"
        fullWidth
        loading={props.isBusy}
        disabled={apiTokenValues(draft) === null}
        onPress={() => submit()}
      />
      <TextButton label="Use OAuth instead" disabled={props.isBusy} onPress={props.onUseOAuth} />
    </>
  );
}

function Field(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <View className="gap-1.5">
      <AppText
        accessibilityElementsHidden
        importantForAccessibility="no"
        className="text-sm text-foreground-muted"
      >
        {props.label}
      </AppText>
      {props.children}
    </View>
  );
}

