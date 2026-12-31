import { useNavigation } from "@react-navigation/native";
import {
  otherMachineWay,
  rankAddMachineCandidates,
  sshUserOf,
  userOfHome,
  withSshUser,
  type AddMachineCandidate,
} from "@solus/client-core/add-machine-candidates";
import { addMachineStatusCard, type SettingsCopyStep } from "@solus/client-core/add-machine-progress";
import { pairCodeSteps } from "@solus/client-core/pairing";
import {
  addMachineOutcomeAnswers,
  PAIR_APPROVAL_TTL_MS,
  type AddMachineAsk,
  type AddMachineWay,
} from "@solus/contracts/add-machine";
import type { SshAddProgress, SshTargetCandidate } from "@solus/contracts/remote-machines";
import { requestExpiryText, type StatusCardState } from "@solus/contracts/types";
import {
  approveInstructions,
  attemptAddMachine,
  fixKeyThenAdd,
  initialChoice,
  makeCheckCode,
  OTHER_MACHINE,
  otherMachineStep,
  chosenSshStep,
  reachableMachines,
  sshAfterJoinStep,
  sshFallbackMessage,
  stepFor,
  typedCodeError,
  typedCodeValue,
  watchSshProgress,
  wayLabel,
  type AddMachineAttempt,
  type AddMachineDeps,
  type AddMachineInput,
  type AddMachineStep,
} from "@solus-mobile/features/conversation/lib/add-machine-card";
import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import { timeLeft } from "@solus-mobile/lib/time";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { openSettings } from "../settings/settings-navigation";
import { Button } from "../../components/ui/Button";
import { StepRail } from "../../components/ui/StepRail";
import { Sheet } from "../../components/ui/Sheet";
import { AddMachineSteps } from "./AddMachineSteps";
import { AddMachineNotice } from "./AddMachineNotice";
import { SshDetails, useSshFields } from "./LinkRequestSshFields";
import { UseSettingsFrom, useSettingsSource } from "../connection/UseSettingsFrom";
import { nearbyUrl } from "../connection/discovery";
import { useListened } from "@solus-mobile/app/app-context";
import { nearby, solus } from "../../runtime";
import { hostRows } from "../layout/workspace/host-stores";




const NO_ASK: AddMachineAsk = { reason: "" };
const MACHINE_SYMBOL: AppSymbolName = "desktopcomputer";

const failedAttempt = (message: string): AddMachineAttempt => ({ kind: "failed", message });

const readyApi = (serverId: string) =>
  solus.connections.state(serverId)?.readiness === "ready"
    ? (solus.connections.connection(serverId)?.api ?? null)
    : null;

function attemptOnSessionHost(
  sessionHostId: string,
  step: AddMachineStep,
  input: AddMachineInput,
  fixKey: boolean,
): Promise<AddMachineAttempt> {
  const session = solus.connections.connection(sessionHostId);
  if (!session) return Promise.resolve(failedAttempt("The session's host cannot be reached now."));
  const deviceLabel = solus.connections.nameOf(sessionHostId) ?? "Solus";
  const deps: AddMachineDeps = { session: session.api, target: readyApi, deviceLabel };
  return fixKey ? fixKeyThenAdd(deps, step, input) : attemptAddMachine(deps, step, input);
}

function attemptInput(
  step: AddMachineStep,
  typed: { requestId: string; checkCode?: string; code: string; password: string; identityFile: string },
): AddMachineInput {
  const input: AddMachineInput = { requestId: typed.requestId, checkCode: typed.checkCode };
  if (step.kind === "code" && typed.code.trim()) input.code = typedCodeValue(typed.code) ?? undefined;
  if (step.kind === "ssh") {
    input.identityFile = typed.identityFile.trim() || undefined;
    if (typed.password) input.authSecret = typed.password;
  }
  return input;
}

interface SentAttempt {
  readonly id: string;
  readonly way: AddMachineWay;
  readonly name: string;
  readonly sshTarget?: string;
}

const wayOfStep = (step: AddMachineStep): AddMachineWay =>
  step.kind === "ssh" ? "ssh" : step.kind === "approve" ? "approve" : "code";

interface WaitingApproval {
  readonly checkCode: string;
  readonly expiresAt: number;
  readonly name: string;
}

export function LinkRequestCard(props: {
  readonly question: PendingQuestion;
  readonly sessionHostId: string;
  readonly responding: boolean;
  readonly mayDrive: boolean;
  readonly onAnswer: (answers: Record<string, string>) => Promise<void>;
}) {
  const ask = props.question.hostLink ?? NO_ASK;
  const [open, setOpen] = useState(false);
  const flow = useAddMachine(ask, props.sessionHostId, props.onAnswer, () => setOpen(false));
  const canRespond = props.question.expired === undefined;
  const busy = props.responding || flow.busy;
  return (
    <View className="gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        <Text className="font-t3-bold text-base text-foreground">Add a machine</Text>
        {ask.reason.trim() ? (
          <Text selectable className="font-sans text-sm leading-5 text-foreground-muted">
            {ask.reason}
          </Text>
        ) : null}
      </View>
      {props.question.expired ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          {requestExpiryText(props.question.expired)}
        </Text>
      ) : null}
      {flow.waiting ? <ApprovalWait waiting={flow.waiting} /> : null}
      {open ? null : <AttemptMessages statusCard={flow.statusCard} error={flow.error} />}
      {!canRespond ? null : props.mayDrive ? (
        <>
          <Button
            label={flow.busy ? "Adding…" : ask.url ? "Review machine…" : "Choose machine…"}
            disabled={busy}
            onPress={() => setOpen(true)}
            tone="primary"
            fullWidth
          />
          <View className="flex-row justify-end">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              hitSlop={8}
              className="px-1 py-1 active:opacity-60 disabled:opacity-50"
              onPress={() => void props.onAnswer(addMachineOutcomeAnswers({ status: "declined" }))}
            >
              <Text className="font-sans text-xs text-foreground-muted">Decline</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <Text className="font-sans text-xs text-foreground-muted">Waiting for an editor</Text>
      )}
      {open ? (
        <AddMachineSheet
          flow={flow}
          disabled={busy}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

function ApprovalWait(props: { readonly waiting: WaitingApproval }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <View className="gap-1 rounded-xl border border-border bg-card p-3">
      <Text className="font-sans text-xs text-foreground-muted">
        Waiting for approval on {props.waiting.name} · {timeLeft(props.waiting.expiresAt, now)}
      </Text>
      <Text
        selectable
        accessibilityLabel={`Check code ${props.waiting.checkCode}`}
        className="font-mono text-2xl tracking-[2px] text-foreground"
      >
        {props.waiting.checkCode}
      </Text>
      <Text selectable className="font-sans text-xs leading-snug text-foreground-muted">
        {approveInstructions(props.waiting.name, props.waiting.checkCode)}
      </Text>
    </View>
  );
}

function useCandidates(ask: AddMachineAsk, sessionHostId: string, isOpen: boolean) {
  const hosts = useListened(hostRows.changes, hostRows.rows);
  const found = useSyncExternalStore(nearby.changes.subscribe, nearby.snapshot);
  const [ssh, setSsh] = useState<readonly SshTargetCandidate[]>([]);
  useEffect(() => {
    if (!isOpen) return;
    let current = true;
    solus.connections
      .connection(sessionHostId)
      ?.api.hostsListSshConfigHosts()
      .then((targets) => current && setSsh(targets))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [isOpen, sessionHostId]);
  return useMemo(() => {
    const known = solus.registry.hosts().map((host) => ({
      hostId: host.id,
      label: solus.connections.nameOf(host.id) ?? host.id,
      routes: host.routes,
      isConnected: solus.connections.state(host.id)?.readiness === "ready",
      mayReach: solus.connections.may(host.id, "host.local.reach"),
      os: host.os,
    }));
    return rankAddMachineCandidates(ask, {
      reachable: reachableMachines(known, sessionHostId),
      ssh,
      nearby: found.hosts
        .filter((host) => host.hostId !== sessionHostId)
        .map((host) => ({ label: host.name, url: nearbyUrl(host), os: host.os })),
    });
  }, [ask, sessionHostId, ssh, found.hosts, hosts]);
}

function selectedStep(
  selectedKey: string,
  candidate: AddMachineCandidate | null,
  options: { otherMachine: string; useCode: boolean; useApproval: boolean; mintRefused: ReadonlySet<string> },
): AddMachineStep | null {
  return selectedKey === OTHER_MACHINE
    ? otherMachineStep(options.otherMachine, options)
    : stepFor(candidate, { ...options, address: "" });
}

function useAddMachine(
  ask: AddMachineAsk,
  sessionHostId: string,
  onAnswer: (answers: Record<string, string>) => Promise<void>,
  onAdded: () => void,
) {
  const [isOpen, setIsOpen] = useState(false);
  const candidates = useCandidates(ask, sessionHostId, isOpen);
  const [choice, setChoice] = useState<string | null>(null);
  const [otherMachine, setOtherMachine] = useState(ask.sshTarget ?? "");
  const [useCode, setUseCode] = useState(false);
  const [useApproval, setUseApproval] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [needsAuth, setNeedsAuth] = useState<string | null>(null);
  const [sshDetailsOpen, setSshDetailsOpen] = useState(false);
  const [sshUser, setSshUser] = useState("");
  const [hostUser, setHostUser] = useState("");
  const [mintRefused, setMintRefused] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sshSteps, setSshSteps] = useState<readonly SshAddProgress[]>([]);
  const [sent, setSent] = useState<SentAttempt | null>(null);
  const [waiting, setWaiting] = useState<WaitingApproval | null>(null);
  const settingsSource = useSettingsSource(sessionHostId);
  const [settingsCopy, setSettingsCopy] = useState<SettingsCopyStep | null>(null);
  const ssh = useSshFields(ask);
  useEffect(() => {
    if (!isOpen) return;
    let current = true;
    solus.connections
      .connection(sessionHostId)
      ?.api.start()
      .then((info) => current && setHostUser(userOfHome(info.homePath)))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [isOpen, sessionHostId]);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const selectedKey = choice ?? initialChoice(ask, candidates);
  const candidate = candidates.find((row) => row.key === selectedKey) ?? null;
  const listedStep = selectedStep(selectedKey, candidate, { otherMachine, useCode, useApproval, mintRefused });
  const step = sshDetailsOpen ? chosenSshStep(listedStep, candidate) : listedStep;
  const codeError = step?.kind === "code" ? typedCodeError(code) : null;
  const statusCard: StatusCardState | null = useMemo(() => {
    if (!sent || !busy) return null;
    return addMachineStatusCard({
      attemptId: sent.id,
      way: sent.way,
      name: sent.name,
      sshTarget: sent.sshTarget,
      sshSteps,
      standing: "running",
      error: "",
      settingsCopy,
    });
  }, [sent, sshSteps, busy, settingsCopy]);
  const ready =
    step !== null &&
    (step.kind !== "code" || !code.trim() || typedCodeValue(code) !== null) &&
    (needsAuth === null || password.length > 0);

  const openSshDetails = (sshTarget: string) => {
    setSshUser(sshUserOf(sshTarget) || hostUser);
    setSshDetailsOpen(true);
    setError(null);
  };

  const closeSshDetails = () => {
    setSshDetailsOpen(false);
    setNeedsAuth(null);
    setPassword("");
    setError(null);
    setSent(null);
    ssh.setKeyFix(null);
    ssh.setIdentityError(null);
  };

  const select = (key: string) => {
    setChoice(key);
    setSshDetailsOpen(false);
    setUseCode(false);
    setUseApproval(false);
    setNeedsAuth(null);
    setPassword("");
    setError(null);
    setSent(null);
    ssh.setKeyFix(null);
    ssh.setIdentityError(null);
  };

  const finish = (attempt: AddMachineAttempt, ranStep: AddMachineStep) => {
    setBusy(false);
    setWaiting(null);
    if (attempt.kind === "added") return onAdded();
    const fallback = attempt.kind === "failed" ? sshFallbackMessage(ranStep, candidate, attempt.message) : null;
    if (fallback) {
      setSshDetailsOpen(false);
      setUseCode(true);
      return setError(fallback);
    }
    if (ranStep.kind === "ssh" && !sshDetailsOpen) {
      setSshUser(sshUserOf(ranStep.sshTarget));
      setSshDetailsOpen(true);
    }
    if (attempt.kind === "needs-auth") return setNeedsAuth(attempt.message);
    if (attempt.kind === "key-permissions") return ssh.setKeyFix(attempt.message);
    if (attempt.field === "identityFile") return ssh.setIdentityError(attempt.message);
    if (ranStep.kind === "code") setUseCode(true);
    setError(attempt.message);
    const refused = attempt.mintRefused;
    if (refused) setMintRefused((current) => new Set(current).add(refused));
  };

  const add = async (fixKey = false) => {
    if (inFlight.current || !step || !ready) return;
    if (step.kind === "ssh" && !sshDetailsOpen) return openSshDetails(step.sshTarget);
    const sentStep: AddMachineStep = step.kind === "ssh" ? { ...step, sshTarget: withSshUser(step.sshTarget, sshUser) } : step;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setNeedsAuth(null);
    ssh.setKeyFix(null);
    ssh.setIdentityError(null);
    const requestId = solus.platform.uuid();
    const checkCode =
      step.kind === "approve" ? makeCheckCode(solus.platform.accountCrypto?.randomBytes) : undefined;
    if (checkCode) setWaiting({ checkCode, expiresAt: Date.now() + PAIR_APPROVAL_TTL_MS, name: step.name });
    const input = attemptInput(step, { requestId, checkCode, code, password, identityFile: ssh.identityFile });
    setCode("");
    setPassword("");
    // A host that this device already has keeps its own settings.
    const knownIds = new Set(solus.registry.hosts().map((host) => host.id));
    let ranStep = sentStep;
    let attempt = await runOnSessionHost(sentStep, input, fixKey);
    const sshStep = sshAfterJoinStep(sentStep, attempt, candidate, { typedCode: Boolean(input.code), useCode, hostUser });
    if (sshStep) {
      ranStep = sshStep;
      attempt = await runOnSessionHost(sshStep, { requestId: solus.platform.uuid() }, false);
    }
    if (attempt.kind === "added") {
      if (!knownIds.has(attempt.outcome.hostId)) await copySettings(attempt.outcome.hostId);
      await onAnswer(addMachineOutcomeAnswers(attempt.outcome));
    }
    inFlight.current = false;
    if (mounted.current) finish(attempt, ranStep);
  };

  const copySettings = async (hostId: string) => {
    const fromId = settingsSource.sourceId;
    if (!fromId || fromId === hostId) return;
    const from = solus.connections.nameOf(fromId) ?? fromId;
    setSettingsCopy({ from, standing: "running" });
    // A failed copy leaves the machine added; the notice says what happened.
    await solus.newHostSettings.copyTo(hostId, fromId).catch(() => {});
  };

  const runOnSessionHost = async (ranStep: AddMachineStep, input: AddMachineInput, fixKey: boolean) => {
    const requestId = input.requestId ?? solus.platform.uuid();
    setSshSteps([]);
    setSent({ id: requestId, way: wayOfStep(ranStep), name: ranStep.name, sshTarget: ranStep.kind === "ssh" ? ranStep.sshTarget : undefined });
    const events = ranStep.kind === "ssh" ? solus.connections.connection(sessionHostId)?.events : null;
    const stopProgress = events
      ? watchSshProgress(events, requestId, (event) => {
          if (mounted.current) setSshSteps((steps) => [...steps, event]);
        })
      : () => {};
    try {
      return await attemptOnSessionHost(sessionHostId, ranStep, input, fixKey);
    } finally {
      stopProgress();
    }
  };

  return {
    sessionHostId,
    ssh,
    candidates,
    selectedKey,
    candidate,
    step,
    otherMachine,
    setOtherMachine,
    useCode,
    setUseCode: (value: boolean) => {
      setUseCode(value);
      setError(null);
      setSent(null);
      if (value) closeSshDetails();
    },
    useSsh: () => {
      if (!candidate?.sshTarget) return;
      setUseCode(false);
      setSent(null);
      openSshDetails(candidate.sshTarget);
    },
    showsCode: useCode || selectedKey === OTHER_MACHINE,
    sshDetailsOpen,
    closeSshDetails,
    sshUser,
    setSshUser,
    useApproval,
    setUseApproval: (value: boolean) => {
      setUseApproval(value);
      setError(null);
      setSent(null);
    },
    code,
    setCode,
    codeError,
    password,
    setPassword,
    needsAuth,
    busy,
    error,
    statusCard,
    waiting,
    ready,
    select,
    add: () => void add(),
    fixKeyAndAdd: () => void add(true),
    setIsOpen,
    settingsSource,
  };
}

export type AddMachineFlow = ReturnType<typeof useAddMachine>;

function AddMachineSheet(props: {
  readonly flow: AddMachineFlow;
  readonly disabled: boolean;
  readonly onClose: () => void;
}) {
  const { flow } = props;
  const insets = useSafeAreaInsets();
  useEffect(() => {
    flow.setIsOpen(true);
    return () => flow.setIsOpen(false);
  }, []);
  const step = flow.step;
  const mayClose = !props.disabled || flow.waiting !== null;
  const sshStep = flow.sshDetailsOpen && step?.kind === "ssh" ? step : null;

  return (
    <Sheet
      title={step ? `Add ${step.name}` : "Add a machine"}
      onClose={props.onClose}
      dismissDisabled={!mayClose}
    >
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          The session's host can then start, message, and wait on sessions there. It appears with
          the other paired devices on that machine, where it can be revoked.
        </Text>
        {sshStep ? (
          <SshDetails flow={flow} step={sshStep} disabled={props.disabled} />
        ) : (
          <MachineList flow={flow} disabled={props.disabled} />
        )}
        {flow.waiting ? <ApprovalWait waiting={flow.waiting} /> : null}
        {step?.kind === "code" && flow.showsCode ? (
          <CodeSteps flow={flow} step={step} disabled={props.disabled} onClose={props.onClose} />
        ) : null}
        { }
        <AttemptMessages statusCard={flow.statusCard} error={sshStep ? null : flow.error} />
        {flow.candidate?.serverId ? null : (
          <UseSettingsFrom source={flow.settingsSource} disabled={props.disabled} />
        )}
        <Button
          label={props.disabled ? "Adding…" : flow.error !== null ? "Try again" : "Add"}
          disabled={props.disabled || !flow.ready}
          onPress={flow.add}
          tone="primary"
          fullWidth
        />
        <OtherWays flow={flow} disabled={props.disabled} />
        {sshStep ? (
          <Button label="Back" tone="secondary" disabled={props.disabled} onPress={flow.closeSshDetails} fullWidth />
        ) : (
          <Button label="Cancel" tone="secondary" disabled={!mayClose} onPress={props.onClose} fullWidth />
        )}
      </ScrollView>
    </Sheet>
  );
}

function MachineList(props: { readonly flow: AddMachineFlow; readonly disabled: boolean }) {
  const { flow } = props;
  const typesMachine = flow.selectedKey === OTHER_MACHINE;
  const typed = flow.otherMachine.trim();
  return (
    <>
      <SettingsSection title="Machine">
        {flow.candidates.map((candidate, index) => (
          <MachineRow
            key={candidate.key}
            candidate={candidate}
            selected={flow.selectedKey === candidate.key}
            separated={index > 0}
            disabled={props.disabled}
            onPress={() => flow.select(candidate.key)}
          />
        ))}
        <SettingsChoiceRow
          label="Other machine…"
          description="An SSH target, such as user@host, or a Solus address."
          selected={typesMachine}
          separated={flow.candidates.length > 0}
          disabled={props.disabled}
          onPress={() => flow.select(OTHER_MACHINE)}
        />
      </SettingsSection>
      {typesMachine ? (
        <View className="gap-1">
          <TextInput
            accessibilityLabel="SSH target or address"
            placeholder="user@host, or http://host:port"
            value={flow.otherMachine}
            onChangeText={flow.setOtherMachine}
            editable={!props.disabled}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            autoComplete="off"
            keyboardType="url"
            spellCheck={false}
          />
          {typed ? (
            <Text className="px-1 font-sans text-xs text-foreground-muted">
              {otherMachineWay(typed) === "ssh" ? "Adds over SSH" : "Joins the Solus at this address, with its code if it asks"}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

function OtherWays(props: { readonly flow: AddMachineFlow; readonly disabled: boolean }) {
  const { flow } = props;
  const step = flow.step;
  const offersCode = step?.kind === "ssh" && flow.candidate?.url !== undefined;
  const offersSsh = step?.kind === "code" && flow.useCode && Boolean(flow.candidate?.sshTarget) && !flow.candidate?.minted;
  return (
    <>
      {offersCode ? (
        <Button
          label="Use a pairing code instead"
          tone="secondary"
          disabled={props.disabled}
          onPress={() => flow.setUseCode(true)}
          fullWidth
        />
      ) : offersSsh ? (
        <Button label="Use SSH instead" tone="secondary" disabled={props.disabled} onPress={flow.useSsh} fullWidth />
      ) : null}
      {(step?.kind === "code" && flow.showsCode) || step?.kind === "approve" ? (
        <Button
          label={step.kind === "approve" ? "Use a pairing code instead" : `Ask ${step.name} to approve instead`}
          tone="secondary"
          disabled={props.disabled}
          onPress={() => flow.setUseApproval(step.kind !== "approve")}
          fullWidth
        />
      ) : null}
    </>
  );
}

function CodeSteps(props: {
  readonly flow: AddMachineFlow;
  readonly step: Extract<AddMachineStep, { kind: "code" }>;
  readonly disabled: boolean;
  readonly onClose: () => void;
}) {
  const { flow, step } = props;
  const navigation = useNavigation();
  const serverId = flow.candidate?.serverId;
  const codeHostId =
    serverId && solus.connections.state(serverId)?.readiness === "ready" ? serverId : null;
  const hasCode = flow.code.trim().length > 0;
  return (
    <StepRail
      steps={[
        { title: `Make a code on ${step.name}`, hint: pairCodeSteps(step.name), state: hasCode ? "done" : "current" },
        { title: "Enter the code here", hint: "With no code, Add first tries to join without one.", state: hasCode ? "current" : "next" },
      ]}
      renderDetail={(_step, index) =>
        index === 0 && codeHostId ? (
          <Pressable
            accessibilityRole="link"
            hitSlop={8}
            className="mt-2 self-start active:opacity-60"
            onPress={() => {
              props.onClose();
              openSettings(navigation, "SettingsEnvironmentDetail", {
                environmentId: codeHostId,
                pairCode: "new",
              });
            }}
          >
            <Text className="font-t3-bold text-sm text-foreground underline">
              Show a code on {step.name}
            </Text>
          </Pressable>
        ) : index === 1 ? (
          <View className="mt-2 gap-1">
            <TextInput
              accessibilityLabel="Pairing code"
              placeholder="123456"
              value={flow.code}
              onChangeText={flow.setCode}
              editable={!props.disabled}
              autoCorrect={false}
              autoCapitalize="none"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              spellCheck={false}
            />
            {flow.codeError ? (
              <Text className="font-sans text-xs text-danger-foreground">{flow.codeError}</Text>
            ) : null}
          </View>
        ) : null
      }
    />
  );
}

function AttemptMessages(props: { readonly statusCard: StatusCardState | null; readonly error: string | null }) {
  return (
    <>
      {props.statusCard ? <AddMachineSteps card={props.statusCard} /> : null}
      {props.statusCard === null && props.error !== null ? <AddMachineNotice kind="error" text={props.error} /> : null}
    </>
  );
}

function MachineRow(props: {
  readonly candidate: AddMachineCandidate;
  readonly selected: boolean;
  readonly separated: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const { candidate } = props;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      className={
        props.separated
          ? "flex-row items-center gap-3 border-t border-border-subtle p-4 active:opacity-70"
          : "flex-row items-center gap-3 p-4 active:opacity-70"
      }
      disabled={props.disabled}
      onPress={props.onPress}
    >
      <SymbolView
        name={candidate.os ? `os.${candidate.os}` : MACHINE_SYMBOL}
        size={18}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-lg text-foreground android:text-base" numberOfLines={1}>
          {candidate.label}
        </Text>
        <Text className="text-sm text-foreground-muted" numberOfLines={1}>
          {candidate.detail}
        </Text>
        {wayLabel(candidate) ? (
          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
            {wayLabel(candidate)}
          </Text>
        ) : null}
      </View>
      {props.selected ? (
        <SymbolView
          name="checkmark"
          size={18}
          tintColorClassName="accent-icon"
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </Pressable>
  );
}

