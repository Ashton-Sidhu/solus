import { resourceAllows } from "@solus/contracts/permissions";
import { Note, useSettingsAction } from "./SettingsFeedback";
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { HostApi } from "@solus/client-core/host-api";
import { setupAgentLabel } from "@solus/client-core/host-update-text";
import {
  MANAGE_PROVIDER_WITH_SOLUS_DESCRIPTION,
  providerInstallAction,
  providerOperationText,
  providerUpdateManagementText,
} from "@solus/client-core/provider-update-text";
import { serverUpdateProgress, serverUpdateStepLine, settledHostUpdate } from "@solus/client-core/server-update-steps";
import { isProviderUpdateActive, type ProviderUpdateStatus } from "@solus/contracts/host-update-types";
import type { ProjectConfig } from "@solus/contracts/types";
import { CODEBASE_NAMING_MODES } from "@solus/contracts/codebases";
import { WORKTREE_BRANCH_NAMING_MODES } from "@solus/contracts/worktree-branch-naming";
import { useListened } from "@solus-mobile/app/app-context";
import { updatesLockMessage } from "@solus-mobile/features/policy/lib/policy-view";
import {
  hostUpdateControls,
  updateStatusText,
  serverUpdateText,
} from "@solus-mobile/features/settings/lib/update-status";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { ServerUpdateSteps } from "./ServerUpdateSteps";
import { SettingsSwitchRow } from "../features/settings/components/SettingsSwitchRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { ListChoiceRow } from "../components/ui/ListChoiceRow";
import { Toast } from "../components/ui/Toast";
import { useSettingsEnvironmentMenu } from "../features/settings/components/SettingsEnvironmentFilterHeader";
import { useSolusSettingsFilter } from "../features/settings/settings-environment-filter";
import { SettingsPage, TextSetting, useHostSettingsPolicies } from "./SettingsPages";
import { ProjectCodebases } from "./ProjectCodebases";
import { solus } from "./runtime";
import { useHostSettingsRead } from "./use-host-settings-read";

const loadUpdate = (api: HostApi) => api.hostUpdateStatus().then(settledHostUpdate);
function HostMaintenance({ id, label }: { id: string; label: string }) {
  const state = useHostSettingsRead(id, loadUpdate, "host.updateStatusChanged");
  const { run, busy } = useSettingsAction(state.refresh);
  const updateLock = updatesLockMessage(useHostSettingsPolicies(id));
  const isCloud = state.data?.install === "cloud" || solus.registry.host(id)?.uplink?.hasManagedCompute === true;
  const { canCheck, action } = hostUpdateControls(
    state.data ?? null,
    !isCloud && !updateLock && solus.connections.may(id, "host.admin"),
  );
  const operation = state.data?.serverUpdate?.operation ?? null;
  const updateProgress = serverUpdateProgress(operation, true);
  // A result is news only for an update this page saw run; an old one stays in the note.
  const seenRunning = useRef(new Set<string>());
  if (operation && updateProgress) seenRunning.current.add(operation.operationId);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const toastKey = operation ? `${operation.operationId}:${operation.phase}` : null;
  const showToast = operation && seenRunning.current.has(operation.operationId) && toastKey !== dismissed;
  return (
    <SettingsSection title={label}>
      <Note>
        {state.data
          ? [
              state.data.currentVersion,
              updateStatusText(state.data),
              operation && !updateProgress && serverUpdateText(operation),
            ]
              .filter(Boolean)
              .join(" · ")
          : (state.error ?? "Reading version…")}
      </Note>
      {updateProgress && <ServerUpdateSteps progress={updateProgress} />}
      {showToast && (
        <Toast
          message={updateProgress ? `Updating Solus on ${label}…`
            : operation.phase === "succeeded" ? `Solus on ${label} updated to ${operation.version}`
            : operation.phase === "cancelled" ? `Solus update cancelled on ${label}`
            : `Could not update Solus on ${label}`}
          description={updateProgress ? serverUpdateStepLine(updateProgress) : operation.message}
          tone={updateProgress || operation.phase === "cancelled" ? "default" : operation.phase === "succeeded" ? "success" : "danger"}
          busy={updateProgress !== null}
          onDismiss={() => setDismissed(toastKey)}
        />
      )}
      {canCheck && (
        <SettingsRow
          icon="arrow.clockwise"
          label="Check for updates"
          disabled={busy}
          onPress={() => void run(() => state.api!.hostCheckForUpdates())}
        />
      )}
      {action.kind === "update" && (
        <SettingsRow
          icon="arrow.down.circle"
          label={"Install " + action.version}
          disabled={busy}
          onPress={() =>
            Alert.alert("Update this host?", "Solus will restart on this host.", [
              { text: "Cancel" },
              {
                text: "Update",
                onPress: () => void run(() => state.api!.hostInstallUpdate()),
              },
            ])
          }
        />
      )}
      {action.kind === "cancel" && (
        <SettingsRow
          icon="xmark"
          label="Cancel update"
          onPress={() => void run(() => state.api!.hostCancelUpdate())}
        />
      )}
      {action.kind === "manual" && <Note>{action.text}</Note>}
      {updateLock && <Note>{updateLock}</Note>}
      {state.data?.providers.map((provider) => (
        <ProviderMaintenance key={provider.agent} status={provider} api={state.api} refresh={state.refresh}
          isCloud={isCloud} mayUpdate={canCheck} hostLabel={label} />
      ))}
    </SettingsSection>
  );
}

function ProviderMaintenance({ status, api, refresh, isCloud, mayUpdate, hostLabel }: {
  status: ProviderUpdateStatus;
  api: HostApi | undefined;
  refresh: () => void;
  isCloud: boolean;
  mayUpdate: boolean;
  hostLabel: string;
}) {
  const [request, setRequest] = useState<{ installation?: "native" | "existing"; pending: boolean }>();
  const [requestError, setRequestError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const label = setupAgentLabel(status.agent);
  const update = status.update;
  const requesting = request?.pending === true;
  const active = requesting || isProviderUpdateActive(update);
  const action = providerInstallAction(status, isCloud);
  const canInstall = !!api && mayUpdate && !active;
  const canRestore = !isCloud && status.installation?.managed && !!status.installation.existingPath;
  const toastKey = update?.operationId ? `${update.operationId}:${update.phase}` : null;

  async function install(installation?: "native" | "existing") {
    if (!canInstall || !api) return;
    setRequest({ installation, pending: true });
    setRequestError(null);
    setDismissed(null);
    try {
      await api.setupInstallAgentCli({
        agent: status.agent,
        installation,
      });
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : String(error));
    } finally {
      refresh();
      setRequest({ installation, pending: false });
    }
  }

  function runAction() {
    if (action?.kind === "manage") {
      Alert.alert(`Manage ${label} with Solus?`, MANAGE_PROVIDER_WITH_SOLUS_DESCRIPTION, [
        { text: "Cancel", style: "cancel" },
        { text: "Install with Solus", onPress: () => void install("native") },
      ]);
    } else if (action?.kind === "update") {
      void install();
    }
  }

  const retry = request?.installation === "existing" && canRestore
    ? () => void install("existing")
    : action ? runAction : undefined;
  const detail = providerMaintenanceDetail(status, isCloud, action?.kind === "manage");
  return (
    <>
      <Note>{label} · {detail}</Note>
      {action && (
        <SettingsRow icon="arrow.down.circle" label={action.label} disabled={!canInstall}
          onPress={runAction} />
      )}
      {canRestore && (
        <SettingsRow icon="arrow.left.arrow.right" label={`Use existing ${label} installation`}
          disabled={!canInstall} onPress={() => void install("existing")} />
      )}
      <ProviderMaintenanceToast status={status} hostLabel={hostLabel} error={requestError}
        requesting={requesting} active={active} followsOperation={!!toastKey && toastKey !== dismissed}
        onRetry={canInstall ? retry : undefined}
        onDismiss={() => { setDismissed(toastKey); setRequestError(null); }} />
    </>
  );
}

function providerMaintenanceDetail(status: ProviderUpdateStatus, isCloud: boolean, offersManagement: boolean) {
  return [
    status.installedVersion ?? (status.installation?.path ? "Version unknown" : "Not installed"),
    providerUpdateManagementText(status, isCloud),
    status.check.kind === "available" && offersManagement ? `${status.check.latestVersion} available` : null,
    status.check.kind === "error" ? status.check.message : null,
    providerOperationText(status.update),
  ].filter(Boolean).join(" · ");
}

function ProviderMaintenanceToast({ status, hostLabel, error, requesting, active, followsOperation, onRetry, onDismiss }: {
  status: ProviderUpdateStatus;
  hostLabel: string;
  error: string | null;
  requesting: boolean;
  active: boolean;
  followsOperation: boolean;
  onRetry?: () => void;
  onDismiss: () => void;
}) {
  if (!error && !requesting && !followsOperation) return null;
  const label = setupAgentLabel(status.agent);
  const update = status.update;
  const phase = requesting ? undefined : update?.phase;
  const failed = error !== null || phase === "failed";
  const succeeded = phase === "succeeded";
  const release = update?.version ? `${label} ${update.version}` : label;
  return (
    <Toast
      message={failed ? `Could not change ${label} on ${hostLabel}`
        : succeeded ? `${release} is ready on ${hostLabel}` : `Updating ${label} on ${hostLabel}…`}
      description={error ?? providerOperationText(update) ?? undefined}
      tone={failed ? "danger" : succeeded ? "success" : "default"}
      busy={active}
      action={failed && onRetry ? { label: "Retry", onPress: onRetry } : undefined}
      onDismiss={onDismiss}
    />
  );
}

export function MaintenanceSettings() {
  const menu = useSettingsEnvironmentMenu();
  const { scopedTargets } = useSolusSettingsFilter();
  return (
    <SettingsPage title="Maintenance" menus={[menu]}>
      {!scopedTargets.length && <Note>Select a connected environment.</Note>}
      {scopedTargets.map((h) => (
        <HostMaintenance key={h.environmentId} id={h.environmentId} label={h.environmentLabel} />
      ))}
    </SettingsPage>
  );
}
export function LabsSettings() {
  return (
    <SettingsPage title="Labs">
      <Note>No experimental settings are available on this version of Solus.</Note>
    </SettingsPage>
  );
}
export function WorktreeSettings() {
  const personal = useListened(solus.personal.changes, solus.personal.current);
  const settings = personal.worktreeBranchNaming;
  const codebaseNaming = personal.codebaseNaming;
  const change = (patch: Partial<typeof settings>) => {
    if (
      solus.personal.set({
        worktreeBranchNaming: {
          ...solus.personal.current().worktreeBranchNaming,
          ...patch,
        },
      }) === "invalid"
    )
      throw new Error("Check the length of the branch prefix and template.");
  };
  return (
    <SettingsPage title="Worktrees">
      <SettingsSection title="Worktree branch naming">
        {WORKTREE_BRANCH_NAMING_MODES.map((mode) => (
          <ListChoiceRow
            key={mode}
            label={{ generated: "Generated", static: "Static", custom: "Custom" }[mode]}
            selected={settings.mode === mode}
            onPress={() => change({ mode })}
          />
        ))}
      </SettingsSection>
      <TextSetting
        label="Branch prefix"
        value={settings.prefix}
        save={(prefix) => change({ prefix })}
      />
      {settings.mode === "custom" && (
        <TextSetting
          label="Branch template"
          hint="Available fields: {prefix}, {slug}, {id}, {user}."
          value={settings.template}
          save={(template) => change({ template })}
        />
      )}
      <SettingsSection title="Codebase naming">
        {CODEBASE_NAMING_MODES.map((mode) => (
          <ListChoiceRow
            key={mode}
            label={{ generated: "Generated name", folders: "From the folder names" }[mode]}
            selected={codebaseNaming === mode}
            onPress={() => solus.personal.set({ codebaseNaming: mode })}
          />
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}
const readWorkspaceProjects = (api: HostApi) => api.workspaceProjectList();
function ProjectNameSettings({ hostId, repositoryKey }: { hostId: string; repositoryKey: string }) {
  const state = useHostSettingsRead(hostId, readWorkspaceProjects, "workspaceProjects.changed");
  const project = state.data?.find((p) => p.repositoryKey === repositoryKey);
  if (!project) return null;
  if (!resourceAllows(project, "edit"))
    return (
      <SettingsSection title="Project">
        <Note>{project.displayName}</Note>
      </SettingsSection>
    );
  return (
    <>
      <TextSetting
        label="Project name"
        value={project.displayName}
        save={async (name) => {
          if (!name.trim()) throw new Error("Enter a project name.");
          await state.api!.workspaceProjectUpdate(project.id, { displayName: name.trim() });
          state.refresh();
        }}
      />
      <TextSetting
        label="Default branch"
        value={project.defaultBranch ?? ""}
        save={async (branch) => {
          await state.api!.workspaceProjectUpdate(project.id, {
            defaultBranch: branch.trim() || null,
          });
          state.refresh();
        }}
      />
    </>
  );
}
function CheckoutSettings({
  hostId,
  path,
  label,
}: {
  hostId: string;
  path: string;
  label: string;
}) {
  const read = useCallback((api: HostApi) => api.projectConfigLoad(path), [path]);
  const state = useHostSettingsRead(hostId, read);
  const { run, busy } = useSettingsAction(state.refresh);
  const repositoryKey = solus.threads
    .projects()
    .find((p) => p.hostId === hostId && p.project.path === path)?.project.repositoryKey;
  return (
    <>
      {repositoryKey && <ProjectNameSettings hostId={hostId} repositoryKey={repositoryKey} />}
      <SettingsSection title={label}>
        <Note>{path}</Note>
        {state.data === undefined ? (
          <Note>{state.error ?? "Reading checkout…"}</Note>
        ) : (
          <SettingsSwitchRow
            label="Complete tasks when their pull request merges"
            value={state.data?.taskDoneOnMerge ?? true}
            disabled={busy}
            onValueChange={(value) =>
              void run(async () => {
                const config: ProjectConfig = (await state.api!.projectConfigLoad(path)) ?? {
                  version: 1,
                };
                await state.api!.projectConfigSave(path, {
                  ...config,
                  taskDoneOnMerge: value,
                });
              })
            }
          />
        )}
        <SettingsRow
          icon="trash"
          label="Remove checkout from projects"
          disabled={!state.api || busy}
          onPress={() =>
            Alert.alert("Remove checkout from projects?", path, [
              { text: "Cancel" },
              {
                text: "Remove",
                style: "destructive",
                onPress: () =>
                  void run(async () => {
                    await state.api!.untrackProject(path);
                    await solus.threads.load(hostId);
                  }),
              },
            ])
          }
        />
      </SettingsSection>
    </>
  );
}
export function ProjectSettings() {
  const menu = useSettingsEnvironmentMenu(),
    nav = useNavigation();
  const { selectedProjects, selectedProjectKey, scopedTargets } = useSolusSettingsFilter();
  return (
    <SettingsPage
      title="Projects"
      menus={[menu]}
      actions={[
        {
          icon: "plus",
          accessibilityLabel: "Add project",
          disabled: !scopedTargets.length,
          onPress: () => nav.navigate("AddProject"),
        },
      ]}
    >
      {selectedProjects.length === 0 && (
        <Note>
          {selectedProjectKey === null
            ? "Choose a project with the filter above to manage its checkouts."
            : "This project has no checkout on the selected environments."}
        </Note>
      )}
      {selectedProjects.map((p) => (
        <CheckoutSettings
          key={p.environmentId + p.id}
          path={p.workspaceRoot}
          hostId={p.environmentId}
          label={p.title}
        />
      ))}
      <ProjectCodebases projects={selectedProjects} />
    </SettingsPage>
  );
}
