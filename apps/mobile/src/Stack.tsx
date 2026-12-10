import type { ReviewSheet } from "./features/review/ReviewSheet";
import type { CheckoutBranches } from "./solus/CheckoutGit";
import { fileRouteLinking } from "./features/files/filePath";
import type { ThreadFilesTreeScreen, ThreadFileScreen } from "./features/files/ThreadFilesRouteScreen";
import type { SourceControlSettings, GithubSettings, IssueTrackerSettings } from "./solus/SourceControlSettings";
import type { AutomationModelPicker } from "./solus/AutomationModelPicker";
import type { WorktreeSettings, MaintenanceSettings, LabsSettings, ProjectSettings } from "./solus/HostSettingsControls";
import type { ScheduledSettings, NewScheduledSettings, EditScheduledSettings } from "./solus/AutomationSettings";
import type { UsageSettings, UsageAccountSettings, VoiceModelSettings } from "./solus/UsageVoiceSettings";
import type { VaultSettings } from "./solus/VaultSettings";
import type { SolusThreadSettings } from "./solus/ThreadSettings";
import type { NotificationSettingsScreen } from "./solus/NotificationSettings";
import type { AgentProfileSettings } from "./solus/AgentProfileSettings";
import type { AddSkillScreen } from "./solus/AddSkillScreen";
import type { SkillScreen } from "./solus/SkillScreen";
import type { SolusAccount, SolusProviders, SolusVoice, SolusHostDetail } from "./solus/SettingsPages";
import type { SharingAccessSettings } from "./solus/SharingAccessSettings";
import { isDraftThreadRoute } from "./features/threads/thread-route-state";
import type { ComponentCatalogScreen } from "./features/development/ComponentCatalogScreen";
import type { PullRequestGuideStopScreen } from "./features/pull-requests/guide/PullRequestGuideScreen";
import type { PullRequestInlineCommentScreen } from "./features/pull-requests/PullRequestInlineCommentScreen";
import type { PullRequestDiscussionScreen } from "./features/pull-requests/PullRequestDiscussionScreen";
import { createWorkspaceStackNavigator } from "./features/layout/createWorkspaceStackNavigator";
import {
  createPathConfigForStaticNavigation,
  getPathFromState,
  NavigationState,
  StackActions,
  useNavigation,
} from "@react-navigation/native";
import { createNativeStackScreen } from "@react-navigation/native-stack";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "./components/ui/AppText";
import { androidWorkspaceDestinationAnimation } from "./lib/android-workspace-navigation";
import { getCompactBrandHeaderOptions } from "./features/layout/workspace/brand-header-options";
import { WorkspaceConnectionStatusProvider } from "./features/home/WorkspaceConnectionTitle";
import { WorkspaceRootScreen } from "./features/layout/workspace/WorkspaceRootScreen";
import {
  recordHomeFocus,
  recordHomeTransitionEnd,
  recordHomeTransitionStart,
} from "./features/home/home-route-visibility";
import { AndroidWorkspaceTabsProvider } from "./features/layout/workspace/AndroidWorkspaceTabsProvider";
import type { PullRequestRouteScreen } from "./features/pull-requests/PullRequestRouteScreen";
import type { PullRequestFileRouteScreen } from "./features/pull-requests/PullRequestFileRouteScreen";
import type { PullRequestFilesSheet } from "./features/pull-requests/PullRequestFiles";
import type { PullRequestReviewSheet } from "./features/pull-requests/PullRequestReviewSheet";
import type { PullRequestReviewersScreen } from "./features/pull-requests/PullRequestReviewersScreen";
import type { PullRequestLabelsScreen } from "./features/pull-requests/PullRequestLabelsScreen";
import type { PullRequestEditScreen } from "./features/pull-requests/PullRequestEditScreen";
import type { PullRequestFilterSearchScreen } from "./features/pull-requests/PullRequestFilterSearchScreen";
import type { IssueAssigneesScreen } from "./features/issues/IssueAssigneesScreen";
import type { IssueEditScreen } from "./features/issues/IssueEditScreen";
import type { IssueLabelsScreen } from "./features/issues/IssueLabelsScreen";
import type { IssueFilterSearchScreen } from "./features/issues/IssueFilterSearchScreen";
import type { IssueRouteScreen } from "./features/issues/IssueRouteScreen";
import {
  RenderErrorBoundary,
  RenderFailureView,
  type RenderFailureProps,
} from "./components/RenderErrorBoundary";
import type { ArchivedThreadsRouteScreen } from "./features/archive/ArchivedThreadsRouteScreen";
import type { AttachmentFileScreen } from "./features/files/AttachmentFileScreen";
import { AdaptiveWorkspaceLayout } from "./features/layout/AdaptiveWorkspaceLayout";
import {
  HardwareKeyboardCommandOverlay,
  HardwareKeyboardCommandProvider,
} from "./features/keyboard/HardwareKeyboardCommandProvider";
import type { ReviewCommentComposerSheet } from "./features/review/ReviewCommentComposerSheet";
import type { ThreadTerminalRouteScreen } from "./features/terminal/ThreadTerminalRouteScreen";
import type { DevicePreviewRouteScreen } from "./features/devices/DevicePreviewRouteScreen";
import type { BrowserPreviewRouteScreen } from "./features/browser/BrowserPreviewRouteScreen";
import type { ThreadRunningServersSheet } from "./features/running-servers/ThreadRunningServersSheet";
import type { LocalPreviewRouteScreen } from "./features/browser/LocalPreviewRouteScreen";
import type { GitCommitSheet } from "./features/threads/git/GitCommitSheet";
import type { GitOverviewSheet } from "./features/threads/git/GitOverviewSheet";
import type { GitConfirmSheet } from "./features/threads/git/GitConfirmSheet";
import type { ThreadPullRequestsSheet } from "./features/threads/ThreadPullRequestsSheet";
import type { ProviderAgentTranscript } from "./features/threads/ProviderAgentTranscript";
import type { ThreadAgentsSheet } from "./features/threads/ThreadAgentsSheet";
import type { LinkedThreadSheet } from "./features/threads/LinkedThreadSheet";
import type { ThreadGuestShareSheet } from "./features/threads/ThreadGuestShareSheet";
import type { ThreadBackgroundWorkSheet } from "./features/threads/ThreadBackgroundWorkSheet";
import type { ThreadQueueSheet } from "./features/threads/ThreadQueueControl";
import {
  FullscreenThreadRouteScreen,
  ThreadRouteScreen,
} from "./features/threads/ThreadRouteScreen";
import type { McpAppFullscreenScreen } from "./features/threads/McpAppFullscreenScreen";
import type { ConnectionsRouteScreen } from "./features/connection/ConnectionsRouteScreen";
import type { ConnectionsNewRouteScreen } from "./features/connection/ConnectionsNewRouteScreen";
import type { AddProjectDestinationRoute } from "./features/projects/AddProjectDestinationRoute";
import type { ThreadWorkspaceSheet } from "./features/threads/ThreadWorkspaceSheet";
import type { AddProjectLocalRoute } from "./features/projects/AddProjectLocalRoute";
import type { AddProjectNewRoute } from "./features/projects/AddProjectNewRoute";
import type { AddProjectRepositoryRoute } from "./features/projects/AddProjectRepositoryRoute";
import type { AddProjectSourceRoute } from "./features/projects/AddProjectSourceRoute";
import type {
  NewTaskBranchPickerRouteScreen,
  NewTaskEnvironmentPickerRouteScreen,
  NewTaskRepositoriesPickerRouteScreen,
} from "./features/threads/NewTaskContextPickerScreens";
import { NewTaskFlowProvider } from "./features/threads/new-task-flow-provider";
import { newTaskFlowKey } from "./features/threads/new-task-flow-state";
import type { NewTaskRouteScreen } from "./features/threads/NewTaskRouteScreen";
import type { SettingsNavigationRouteScreen } from "./features/settings/SettingsNavigationRouteScreen";
import type { SettingsAppearanceRouteScreen } from "./features/settings/SettingsAppearanceRouteScreen";
import type { SettingsThreadRowsRouteScreen } from "./features/settings/SettingsThreadRowsRouteScreen";
import type { SettingsClientStorageRouteScreen } from "./features/settings/SettingsClientStorageRouteScreen";
import type { SettingsDiagnosticsRouteScreen } from "./features/diagnostics/SettingsDiagnosticsRouteScreen";
import type { SettingsEnvironmentsRouteScreen } from "./features/settings/SettingsEnvironmentsRouteScreen";
import type { SettingsFollowUpRouteScreen } from "./features/settings/SettingsFollowUpRouteScreen";
import type { SettingsLanguageRouteScreen } from "./features/settings/SettingsLanguageRouteScreen";
import type { SettingsThreadsRouteScreen } from "./features/settings/SettingsServerControlsRouteScreen";
import type { ScheduledTaskBranchPickerRouteScreen, ScheduledTaskThreadPickerRouteScreen } from "./features/settings/ScheduledTaskPickerScreens";
import type { SettingsKeyboardRouteScreen } from "./features/settings/SettingsKeyboardRouteScreen";
import type { SettingsLegalRouteScreen } from "./features/settings/SettingsLegalRouteScreen";
import type {
  SettingsOpenSourceLicenseRouteScreen,
  SettingsOpenSourceLicensesRouteScreen,
} from "./features/settings/SettingsOpenSourceLicensesRouteScreen";
import type { SettingsProjectGroupingRouteScreen } from "./features/settings/SettingsProjectGroupingRouteScreen";
import type { SettingsAboutRouteScreen } from "./features/settings/SettingsAboutRouteScreen";
import type { SettingsRouteScreen } from "./features/settings/SettingsRouteScreen";
import { SettingsEnvironmentFilterProvider } from "./features/settings/settings-environment-filter";
import { openSettings, settingsOpenIn } from "./features/settings/settings-navigation";
import { DEFAULT_SETTINGS_PAGE } from "./features/layout/workspace/workspace-tab-navigation";
import {
  isWorkspaceOverlayRoute,
  registerPresentedRoutes,
} from "./features/layout/workspace-overlay-routes";
import { ShowcaseReadyMarker } from "./features/showcase/ShowcaseCaptureCoordinator";
import { immersiveRoute, modalRoute, pageRoute, sheetRoute } from "./features/layout/route-options";
import { deriveLayout } from "./lib/layout";
import { useNativeLayoutMetrics } from "./native/native-layout-metrics";
import { isPresentedRoute } from "./native/workspace-stack-projection";
import { workspaceDetailRouter } from "./features/layout/workspace/workspace-detail-selection";

type LazyScreenProps<Props> = [Props] extends [object] ? Props : {};

function lazyScreen<Props>(load: () => ComponentType<LazyScreenProps<Props>>): ComponentType<LazyScreenProps<Props>> {
  let Loaded: ComponentType<LazyScreenProps<Props>> | undefined;
  return function LazyScreen(props: LazyScreenProps<Props>) {
    Loaded ??= load();
    return createElement(Loaded, props);
  };
}

function lazyRouteBody<Props>(load: () => ComponentType): ComponentType<Props> {
  let Body: ComponentType | undefined;
  return function LazyRouteBody() {
    Body ??= load();
    return createElement(Body);
  };
}

const LazySettingsRouteScreen = lazyScreen<ComponentProps<typeof SettingsRouteScreen>>(
  () => require("./features/settings/SettingsRouteScreen").SettingsRouteScreen,
);
const LazySolusHosts = lazyRouteBody<ComponentProps<typeof SettingsEnvironmentsRouteScreen>>(
  () => require("./solus/Settings").SolusHosts,
);
const LazyConnectionsSolusHosts = lazyRouteBody<ComponentProps<typeof ConnectionsRouteScreen>>(
  () => require("./solus/Settings").SolusHosts,
);
const LazySolusHostDetail = lazyScreen<ComponentProps<typeof SolusHostDetail>>(
  () => require("./solus/SettingsPages").SolusHostDetail,
);
const LazySolusSessionSettings = lazyRouteBody<ComponentProps<typeof SettingsThreadsRouteScreen>>(
  () => require("./solus/Settings").SolusSessionSettings,
);
const LazySourceControlSettings = lazyScreen<ComponentProps<typeof SourceControlSettings>>(
  () => require("./solus/SourceControlSettings").SourceControlSettings,
);
const LazyGithubSettings = lazyScreen<ComponentProps<typeof GithubSettings>>(
  () => require("./solus/SourceControlSettings").GithubSettings,
);
const LazyIssueTrackerSettings = lazyScreen<ComponentProps<typeof IssueTrackerSettings>>(
  () => require("./solus/SourceControlSettings").IssueTrackerSettings,
);
const LazyWorktreeSettings = lazyScreen<ComponentProps<typeof WorktreeSettings>>(
  () => require("./solus/HostSettingsControls").WorktreeSettings,
);
const LazyVaultSettings = lazyScreen<ComponentProps<typeof VaultSettings>>(
  () => require("./solus/VaultSettings").VaultSettings,
);
const LazyLabsSettings = lazyScreen<ComponentProps<typeof LabsSettings>>(
  () => require("./solus/HostSettingsControls").LabsSettings,
);
const LazySolusProviders = lazyScreen<ComponentProps<typeof SolusProviders>>(
  () => require("./solus/SettingsPages").SolusProviders,
);
const LazyMaintenanceSettings = lazyScreen<ComponentProps<typeof MaintenanceSettings>>(
  () => require("./solus/HostSettingsControls").MaintenanceSettings,
);
const LazyAgentProfileSettings = lazyScreen<ComponentProps<typeof AgentProfileSettings>>(
  () => require("./solus/AgentProfileSettings").AgentProfileSettings,
);
const LazyAddSkillScreen = lazyScreen<ComponentProps<typeof AddSkillScreen>>(
  () => require("./solus/AddSkillScreen").AddSkillScreen,
);
const LazySkillScreen = lazyScreen<ComponentProps<typeof SkillScreen>>(
  () => require("./solus/SkillScreen").SkillScreen,
);
const LazySolusAccount = lazyScreen<ComponentProps<typeof SolusAccount>>(
  () => require("./solus/SettingsPages").SolusAccount,
);
const LazySharingAccessSettings = lazyScreen<ComponentProps<typeof SharingAccessSettings>>(
  () => require("./solus/SharingAccessSettings").SharingAccessSettings,
);
const LazyNotificationSettingsScreen = lazyScreen<ComponentProps<typeof NotificationSettingsScreen>>(
  () => require("./solus/NotificationSettings").NotificationSettingsScreen,
);
const LazySettingsAboutRouteScreen = lazyScreen<ComponentProps<typeof SettingsAboutRouteScreen>>(
  () => require("./features/settings/SettingsAboutRouteScreen").SettingsAboutRouteScreen,
);
const LazyConnectionsNewRouteScreen = lazyScreen<ComponentProps<typeof ConnectionsNewRouteScreen>>(
  () => require("./features/connection/ConnectionsNewRouteScreen").ConnectionsNewRouteScreen,
);
const LazyArchivedThreadsRouteScreen = lazyScreen<ComponentProps<typeof ArchivedThreadsRouteScreen>>(
  () => require("./features/archive/ArchivedThreadsRouteScreen").ArchivedThreadsRouteScreen,
);
const LazySettingsNavigationRouteScreen = lazyScreen<ComponentProps<typeof SettingsNavigationRouteScreen>>(
  () => require("./features/settings/SettingsNavigationRouteScreen").SettingsNavigationRouteScreen,
);
const LazySettingsThreadRowsRouteScreen = lazyScreen<ComponentProps<typeof SettingsThreadRowsRouteScreen>>(
  () => require("./features/settings/SettingsThreadRowsRouteScreen").SettingsThreadRowsRouteScreen,
);
const LazySettingsAppearanceRouteScreen = lazyScreen<ComponentProps<typeof SettingsAppearanceRouteScreen>>(
  () => require("./features/settings/SettingsAppearanceRouteScreen").SettingsAppearanceRouteScreen,
);
const LazySettingsProjectGroupingRouteScreen = lazyScreen<ComponentProps<typeof SettingsProjectGroupingRouteScreen>>(
  () => require("./features/settings/SettingsProjectGroupingRouteScreen").SettingsProjectGroupingRouteScreen,
);
const LazySettingsLanguageRouteScreen = lazyScreen<ComponentProps<typeof SettingsLanguageRouteScreen>>(
  () => require("./features/settings/SettingsLanguageRouteScreen").SettingsLanguageRouteScreen,
);
const LazyProjectSettings = lazyScreen<ComponentProps<typeof ProjectSettings>>(
  () => require("./solus/HostSettingsControls").ProjectSettings,
);
const LazySettingsKeyboardRouteScreen = lazyScreen<ComponentProps<typeof SettingsKeyboardRouteScreen>>(
  () => require("./features/settings/SettingsKeyboardRouteScreen").SettingsKeyboardRouteScreen,
);
const LazySolusVoice = lazyScreen<ComponentProps<typeof SolusVoice>>(
  () => require("./solus/SettingsPages").SolusVoice,
);
const LazyVoiceModelSettings = lazyScreen<ComponentProps<typeof VoiceModelSettings>>(
  () => require("./solus/UsageVoiceSettings").VoiceModelSettings,
);
const LazySettingsFollowUpRouteScreen = lazyScreen<ComponentProps<typeof SettingsFollowUpRouteScreen>>(
  () => require("./features/settings/SettingsFollowUpRouteScreen").SettingsFollowUpRouteScreen,
);
const LazyScheduledSettings = lazyScreen<ComponentProps<typeof ScheduledSettings>>(
  () => require("./solus/AutomationSettings").ScheduledSettings,
);
const LazyNewScheduledSettings = lazyScreen<ComponentProps<typeof NewScheduledSettings>>(
  () => require("./solus/AutomationSettings").NewScheduledSettings,
);
const LazyEditScheduledSettings = lazyScreen<ComponentProps<typeof EditScheduledSettings>>(
  () => require("./solus/AutomationSettings").EditScheduledSettings,
);
const LazyScheduledTaskBranchPickerRouteScreen = lazyScreen<ComponentProps<typeof ScheduledTaskBranchPickerRouteScreen>>(
  () => require("./features/settings/ScheduledTaskPickerScreens").ScheduledTaskBranchPickerRouteScreen,
);
const LazyScheduledTaskThreadPickerRouteScreen = lazyScreen<ComponentProps<typeof ScheduledTaskThreadPickerRouteScreen>>(
  () => require("./features/settings/ScheduledTaskPickerScreens").ScheduledTaskThreadPickerRouteScreen,
);
const LazyAutomationModelPicker = lazyScreen<ComponentProps<typeof AutomationModelPicker>>(
  () => require("./solus/AutomationModelPicker").AutomationModelPicker,
);
const LazySettingsClientStorageRouteScreen = lazyScreen<ComponentProps<typeof SettingsClientStorageRouteScreen>>(
  () => require("./features/settings/SettingsClientStorageRouteScreen").SettingsClientStorageRouteScreen,
);
const LazySettingsDiagnosticsRouteScreen = lazyScreen<ComponentProps<typeof SettingsDiagnosticsRouteScreen>>(
  () => require("./features/diagnostics/SettingsDiagnosticsRouteScreen").SettingsDiagnosticsRouteScreen,
);
const LazyUsageAccountSettings = lazyScreen<ComponentProps<typeof UsageAccountSettings>>(
  () => require("./solus/UsageVoiceSettings").UsageAccountSettings,
);
const LazySettingsOpenSourceLicensesRouteScreen = lazyScreen<ComponentProps<typeof SettingsOpenSourceLicensesRouteScreen>>(
  () => require("./features/settings/SettingsOpenSourceLicensesRouteScreen").SettingsOpenSourceLicensesRouteScreen,
);
const LazySettingsOpenSourceLicenseRouteScreen = lazyScreen<ComponentProps<typeof SettingsOpenSourceLicenseRouteScreen>>(
  () => require("./features/settings/SettingsOpenSourceLicensesRouteScreen").SettingsOpenSourceLicenseRouteScreen,
);
const LazyUsageSettings = lazyScreen<ComponentProps<typeof UsageSettings>>(
  () => require("./solus/UsageVoiceSettings").UsageSettings,
);
const LazyComponentCatalogScreen = lazyRouteBody<ComponentProps<typeof ComponentCatalogScreen>>(
  () => require("./solus/Wip").Wip,
);
const LazyThreadTerminalRouteScreen = lazyRouteBody<ComponentProps<typeof ThreadTerminalRouteScreen>>(
  () => require("./solus/Wip").Wip,
);
const LazyPullRequestRouteScreen = lazyScreen<ComponentProps<typeof PullRequestRouteScreen>>(
  () => require("./features/pull-requests/PullRequestRouteScreen").PullRequestRouteScreen,
);
const LazyPullRequestGuideStopScreen = lazyScreen<ComponentProps<typeof PullRequestGuideStopScreen>>(
  () => require("./features/pull-requests/guide/PullRequestGuideScreen").PullRequestGuideStopScreen,
);
const LazyPullRequestFileRouteScreen = lazyScreen<ComponentProps<typeof PullRequestFileRouteScreen>>(
  () => require("./features/pull-requests/PullRequestFileRouteScreen").PullRequestFileRouteScreen,
);
const LazyPullRequestFilesSheet = lazyScreen<ComponentProps<typeof PullRequestFilesSheet>>(
  () => require("./features/pull-requests/PullRequestFiles").PullRequestFilesSheet,
);
const LazyPullRequestReviewersScreen = lazyScreen<ComponentProps<typeof PullRequestReviewersScreen>>(
  () => require("./features/pull-requests/PullRequestReviewersScreen").PullRequestReviewersScreen,
);
const LazyPullRequestLabelsScreen = lazyScreen<ComponentProps<typeof PullRequestLabelsScreen>>(
  () => require("./features/pull-requests/PullRequestLabelsScreen").PullRequestLabelsScreen,
);
const LazyPullRequestFilterSearchScreen = lazyScreen<ComponentProps<typeof PullRequestFilterSearchScreen>>(
  () => require("./features/pull-requests/PullRequestFilterSearchScreen").PullRequestFilterSearchScreen,
);
const LazyPullRequestDiscussionScreen = lazyScreen<ComponentProps<typeof PullRequestDiscussionScreen>>(
  () => require("./features/pull-requests/PullRequestDiscussionScreen").PullRequestDiscussionScreen,
);
const LazyPullRequestInlineCommentScreen = lazyScreen<ComponentProps<typeof PullRequestInlineCommentScreen>>(
  () => require("./features/pull-requests/PullRequestInlineCommentScreen").PullRequestInlineCommentScreen,
);
const LazyPullRequestReviewSheet = lazyScreen<ComponentProps<typeof PullRequestReviewSheet>>(
  () => require("./features/pull-requests/PullRequestReviewSheet").PullRequestReviewSheet,
);
const LazyPullRequestEditScreen = lazyScreen<ComponentProps<typeof PullRequestEditScreen>>(
  () => require("./features/pull-requests/PullRequestEditScreen").PullRequestEditScreen,
);
const LazyIssueRouteScreen = lazyScreen<ComponentProps<typeof IssueRouteScreen>>(
  () => require("./features/issues/IssueRouteScreen").IssueRouteScreen,
);
const LazyIssueEditScreen = lazyScreen<ComponentProps<typeof IssueEditScreen>>(
  () => require("./features/issues/IssueEditScreen").IssueEditScreen,
);
const LazyIssueLabelsScreen = lazyScreen<ComponentProps<typeof IssueLabelsScreen>>(
  () => require("./features/issues/IssueLabelsScreen").IssueLabelsScreen,
);
const LazyIssueAssigneesScreen = lazyScreen<ComponentProps<typeof IssueAssigneesScreen>>(
  () => require("./features/issues/IssueAssigneesScreen").IssueAssigneesScreen,
);
const LazyIssueFilterSearchScreen = lazyScreen<ComponentProps<typeof IssueFilterSearchScreen>>(
  () => require("./features/issues/IssueFilterSearchScreen").IssueFilterSearchScreen,
);
const LazyNewTaskRouteScreen = lazyScreen<ComponentProps<typeof NewTaskRouteScreen>>(
  () => require("./features/threads/NewTaskRouteScreen").NewTaskRouteScreen,
);
const LazyNewTaskEnvironmentPickerRouteScreen = lazyScreen<ComponentProps<typeof NewTaskEnvironmentPickerRouteScreen>>(
  () => require("./features/threads/NewTaskContextPickerScreens").NewTaskEnvironmentPickerRouteScreen,
);
const LazyNewTaskBranchPickerRouteScreen = lazyScreen<ComponentProps<typeof NewTaskBranchPickerRouteScreen>>(
  () => require("./features/threads/NewTaskContextPickerScreens").NewTaskBranchPickerRouteScreen,
);
const LazyNewTaskRepositoriesPickerRouteScreen = lazyScreen<ComponentProps<typeof NewTaskRepositoriesPickerRouteScreen>>(
  () => require("./features/threads/NewTaskContextPickerScreens").NewTaskRepositoriesPickerRouteScreen,
);
const LazyAddProjectSourceRoute = lazyScreen<ComponentProps<typeof AddProjectSourceRoute>>(
  () => require("./features/projects/AddProjectSourceRoute").AddProjectSourceRoute,
);
const LazyAddProjectRepositoryRoute = lazyScreen<ComponentProps<typeof AddProjectRepositoryRoute>>(
  () => require("./features/projects/AddProjectRepositoryRoute").AddProjectRepositoryRoute,
);
const LazyAddProjectDestinationRoute = lazyScreen<ComponentProps<typeof AddProjectDestinationRoute>>(
  () => require("./features/projects/AddProjectDestinationRoute").AddProjectDestinationRoute,
);
const LazyAddProjectLocalRoute = lazyScreen<ComponentProps<typeof AddProjectLocalRoute>>(
  () => require("./features/projects/AddProjectLocalRoute").AddProjectLocalRoute,
);
const LazyAddProjectNewRoute = lazyScreen<ComponentProps<typeof AddProjectNewRoute>>(
  () => require("./features/projects/AddProjectNewRoute").AddProjectNewRoute,
);
const LazyThreadFilesTreeScreen = lazyScreen<ComponentProps<typeof ThreadFilesTreeScreen>>(
  () => require("./features/files/ThreadFilesRouteScreen").ThreadFilesTreeScreen,
);
const LazyThreadFileScreen = lazyScreen<ComponentProps<typeof ThreadFileScreen>>(
  () => require("./features/files/ThreadFilesRouteScreen").ThreadFileScreen,
);
const LazyAttachmentFileScreen = lazyScreen<ComponentProps<typeof AttachmentFileScreen>>(
  () => require("./features/files/AttachmentFileScreen").AttachmentFileScreen,
);
const LazySolusThreadSettings = lazyScreen<ComponentProps<typeof SolusThreadSettings>>(
  () => require("./solus/ThreadSettings").SolusThreadSettings,
);
const LazyDevicePreviewRouteScreen = lazyScreen<ComponentProps<typeof DevicePreviewRouteScreen>>(
  () => require("./features/devices/DevicePreviewRouteScreen").DevicePreviewRouteScreen,
);
const LazyBrowserPreviewRouteScreen = lazyScreen<ComponentProps<typeof BrowserPreviewRouteScreen>>(
  () => require("./features/browser/BrowserPreviewRouteScreen").BrowserPreviewRouteScreen,
);
const LazyLocalPreviewRouteScreen = lazyScreen<ComponentProps<typeof LocalPreviewRouteScreen>>(
  () => require("./features/browser/LocalPreviewRouteScreen").LocalPreviewRouteScreen,
);
const LazyThreadRunningServersSheet = lazyScreen<ComponentProps<typeof ThreadRunningServersSheet>>(
  () => require("./features/running-servers/ThreadRunningServersSheet").ThreadRunningServersSheet,
);
const LazyReviewSheet = lazyScreen<ComponentProps<typeof ReviewSheet>>(
  () => require("./features/review/ReviewSheet").ReviewSheet,
);
const LazyReviewCommentComposerSheet = lazyScreen<ComponentProps<typeof ReviewCommentComposerSheet>>(
  () => require("./features/review/ReviewCommentComposerSheet").ReviewCommentComposerSheet,
);
const LazyMcpAppFullscreenScreen = lazyScreen<ComponentProps<typeof McpAppFullscreenScreen>>(
  () => require("./features/threads/McpAppFullscreenScreen").McpAppFullscreenScreen,
);
const LazyThreadWorkspaceSheet = lazyScreen<ComponentProps<typeof ThreadWorkspaceSheet>>(
  () => require("./features/threads/ThreadWorkspaceSheet").ThreadWorkspaceSheet,
);
const LazyThreadQueueSheet = lazyScreen<ComponentProps<typeof ThreadQueueSheet>>(
  () => require("./features/threads/ThreadQueueControl").ThreadQueueSheet,
);
const LazyThreadBackgroundWorkSheet = lazyScreen<ComponentProps<typeof ThreadBackgroundWorkSheet>>(
  () => require("./features/threads/ThreadBackgroundWorkSheet").ThreadBackgroundWorkSheet,
);
const LazyProviderAgentTranscript = lazyScreen<ComponentProps<typeof ProviderAgentTranscript>>(
  () => require("./features/threads/ProviderAgentTranscript").ProviderAgentTranscript,
);
const LazyThreadAgentsSheet = lazyScreen<ComponentProps<typeof ThreadAgentsSheet>>(
  () => require("./features/threads/ThreadAgentsSheet").ThreadAgentsSheet,
);
const LazyLinkedThreadSheet = lazyScreen<ComponentProps<typeof LinkedThreadSheet>>(
  () => require("./features/threads/LinkedThreadSheet").LinkedThreadSheet,
);
const LazyThreadGuestShareSheet = lazyScreen<ComponentProps<typeof ThreadGuestShareSheet>>(
  () => require("./features/threads/ThreadGuestShareSheet").ThreadGuestShareSheet,
);
const LazyGitOverviewSheet = lazyScreen<ComponentProps<typeof GitOverviewSheet>>(
  () => require("./features/threads/git/GitOverviewSheet").GitOverviewSheet,
);
const LazyThreadPullRequestsSheet = lazyScreen<ComponentProps<typeof ThreadPullRequestsSheet>>(
  () => require("./features/threads/ThreadPullRequestsSheet").ThreadPullRequestsSheet,
);
const LazyGitCommitSheet = lazyScreen<ComponentProps<typeof GitCommitSheet>>(
  () => require("./features/threads/git/GitCommitSheet").GitCommitSheet,
);
const LazyCheckoutBranches = lazyScreen<ComponentProps<typeof CheckoutBranches>>(
  () => require("./solus/CheckoutGit").CheckoutBranches,
);
const LazyGitConfirmSheet = lazyScreen<ComponentProps<typeof GitConfirmSheet>>(
  () => require("./features/threads/git/GitConfirmSheet").GitConfirmSheet,
);
const LazySettingsLegalRouteScreen = lazyScreen<ComponentProps<typeof SettingsLegalRouteScreen>>(
  () => require("./features/settings/SettingsLegalRouteScreen").SettingsLegalRouteScreen,
);

const settingsPage = () => pageRoute({ itemStyle: "standard" });

const { title: _compactBrandTitle, ...compactBrandHeaderOptions } = getCompactBrandHeaderOptions();


const ROUTE_TITLES: Readonly<Record<string, string>> = {
  Settings: msg("Settings"),
  SettingsEnvironments: msg("Environments"),
  SettingsEnvironmentDetail: msg("Environment"),
  SettingsEnvironmentNewThreads: msg("Threads"),
  SettingsEnvironmentSourceControl: msg("Source control & issues"),
  SettingsSourceControlProvider: msg("Provider", {
    $context: "settings page of one source control provider",
  }),
  SettingsIssueTracker: msg("Issue tracker"),
  SettingsEnvironmentAgentBehavior: msg("Threads"),
  SettingsWorktrees: msg("Worktrees"),
  SettingsVault: msg("Vault"),
  SettingsLabs: msg("Labs"),
  SettingsProviderAccounts: msg("Providers"),
  SettingsEnvironmentMaintenance: msg("Maintenance"),
  SettingsAgentProfile: msg("Agent profile"),
  SettingsAddSkill: msg("Add a skill"),
  SettingsSkill: msg("Skill"),
  SettingsSolusAccount: msg("Solus Cloud"),
  SettingsSharingAccess: msg("Sharing & access"),
  SettingsNotifications: msg("Notifications"),
  SettingsThreads: msg("Threads"),
  SettingsAbout: msg("About"),
  SettingsEnvironmentNew: msg("Add Environment"),
  SettingsArchive: msg("Archive", { $context: "noun, settings page of archived threads" }),
  SettingsNavigation: msg("Navigation tabs"),
  SettingsThreadRows: msg("Session rows"),
  SettingsAppearance: msg("Appearance"),
  SettingsProjectGrouping: msg("General"),
  SettingsOrganization: msg("General"),
  SettingsLanguage: msg("Language"),
  SettingsProjectOverview: msg("Projects"),
  SettingsKeyboard: msg("Keyboard"),
  SettingsVoice: msg("Voice"),
  SettingsFollowUp: msg("Chat", { $context: "noun, settings page title" }),
  SettingsScheduledTasks: msg("Scheduled tasks"),
  SettingsScheduledTaskNew: msg("New scheduled task"),
  SettingsScheduledTaskEdit: msg("Edit scheduled task"),
  SettingsScheduledTaskBranch: msg("Base branch"),
  SettingsScheduledTaskThread: msg("Destination"),
  SettingsClientStorage: msg("Client Storage"),
  SettingsDiagnostics: msg("Diagnostics"),
  SettingsUsageAccount: msg("Account"),
  SettingsOpenSourceLicenses: msg("Open source licenses"),
  SettingsOpenSourceLicense: msg("License notice"),
  SettingsUsage: msg("Usage"),
  ComponentCatalog: msg("UI components"),
  NewTaskProject: msg("Choose project"),
  NewTaskEnvironment: msg("Environment"),
  NewTaskBranch: msg("Branch"),
  NewTaskRepositories: msg("Repositories"),
  AddProject: msg("Add project"),
  ThreadFiles: msg("Files"),
  SettingsLegal: msg("Legal"),
  ConnectOnboarding: msg("Connect to Solus"),
  Connections: msg("Environments"),
  ConnectionsNew: msg("Add Environment"),
};


const THREAD_SETTINGS_ROUTE = sheetRoute({
  detent: "full",
  header: "none",
  android: "card",
  spansRail: true,
});


const SEARCH_SHEET_ROUTE = sheetRoute({ detent: 0.75, android: "card", itemStyle: "editor" });

const SETTINGS_SCREENS = {
  Settings: createNativeStackScreen({
    screen: LazySettingsRouteScreen,
    linking: "settings",
    options: {
      ...pageRoute({ itemStyle: "standard", root: true }),
      ...(Platform.OS === "android" ? { animation: "none" as const } : {}),
    },
  }),
  SettingsEnvironments: createNativeStackScreen({
    screen: LazySolusHosts,
    linking: "settings/environments",
    options: settingsPage(),
  }),
  SettingsEnvironmentDetail: createNativeStackScreen({
    screen: LazySolusHostDetail,
    linking: "settings/environments/:environmentId",
    options: settingsPage(),
  }),
  SettingsEnvironmentNewThreads: createNativeStackScreen({
    screen: LazySolusSessionSettings,
    linking: "settings/new-threads",
    options: settingsPage(),
  }),
  SettingsEnvironmentSourceControl: createNativeStackScreen({
    screen: LazySourceControlSettings,
    linking: "settings/source-control",
    options: settingsPage(),
  }),
  SettingsSourceControlProvider: createNativeStackScreen({
    screen: LazyGithubSettings,
    options: settingsPage(),
  }),
  SettingsIssueTracker: createNativeStackScreen({
    screen: LazyIssueTrackerSettings,
    options: settingsPage(),
  }),
  SettingsEnvironmentAgentBehavior: createNativeStackScreen({
    screen: LazySolusSessionSettings,
    linking: "settings/agent-behavior",
    options: settingsPage(),
  }),
  SettingsWorktrees: createNativeStackScreen({
    screen: LazyWorktreeSettings,
    linking: "settings/worktrees",
    options: settingsPage(),
  }),
  SettingsVault: createNativeStackScreen({
    screen: LazyVaultSettings,
    linking: "settings/vault",
    options: settingsPage(),
  }),
  SettingsLabs: createNativeStackScreen({
    screen: LazyLabsSettings,
    linking: "settings/labs",
    options: settingsPage(),
  }),
  SettingsProviderAccounts: createNativeStackScreen({
    screen: LazySolusProviders,
    linking: "settings/provider-accounts",
    options: settingsPage(),
  }),
  SettingsEnvironmentMaintenance: createNativeStackScreen({
    screen: LazyMaintenanceSettings,
    linking: "settings/maintenance",
    options: settingsPage(),
  }),
  SettingsAgentProfile: createNativeStackScreen({ screen: LazyAgentProfileSettings, linking:"settings/agent-profile", options:settingsPage() }),
  SettingsAddSkill: createNativeStackScreen({
    screen: LazyAddSkillScreen,
    options: settingsPage(),
  }),
  SettingsSkill: createNativeStackScreen({
    screen: LazySkillScreen,
    options: settingsPage(),
  }),
  SettingsSolusAccount: createNativeStackScreen({screen: LazySolusAccount, linking:"settings/solus-account",options:settingsPage()}),
  SettingsSharingAccess: createNativeStackScreen({
    screen: LazySharingAccessSettings,
    linking: "settings/sharing-access",
    options: settingsPage(),
  }),
  SettingsNotifications: createNativeStackScreen({
    screen: LazyNotificationSettingsScreen,
    linking: "settings/notifications",
    options: settingsPage(),
  }),
  SettingsThreads: createNativeStackScreen({
    screen: LazySolusSessionSettings,
    linking: "settings/thread-preferences",
    options: settingsPage(),
  }),
  SettingsAbout: createNativeStackScreen({
    screen: LazySettingsAboutRouteScreen,
    linking: "settings/about",
    options: settingsPage(),
  }),
  SettingsEnvironmentNew: createNativeStackScreen({
    screen: LazyConnectionsNewRouteScreen,
    linking: "settings/environment-new",
    options: settingsPage(),
  }),
  SettingsArchive: createNativeStackScreen({
    screen: LazyArchivedThreadsRouteScreen,
    linking: "settings/archive",
    options: settingsPage(),
  }),
  SettingsNavigation: createNativeStackScreen({
    screen: LazySettingsNavigationRouteScreen,
    linking: "settings/navigation-tabs",
    options: settingsPage(),
  }),
  SettingsThreadRows: createNativeStackScreen({
    screen: LazySettingsThreadRowsRouteScreen,
    linking: "settings/thread-rows",
    options: settingsPage(),
  }),
  SettingsAppearance: createNativeStackScreen({
    screen: LazySettingsAppearanceRouteScreen,
    linking: "settings/appearance",
    options: settingsPage(),
  }),
  SettingsProjectGrouping: createNativeStackScreen({
    screen: LazySettingsProjectGroupingRouteScreen,
    linking: "settings/project-grouping",
    options: settingsPage(),
  }),
  SettingsOrganization: createNativeStackScreen({
    screen: LazySettingsProjectGroupingRouteScreen,
    linking: "settings/organization",
    options: settingsPage(),
  }),
  SettingsLanguage: createNativeStackScreen({
    screen: LazySettingsLanguageRouteScreen,
    linking: "settings/language",
    options: settingsPage(),
  }),
  SettingsProjectOverview: createNativeStackScreen({
    screen: LazyProjectSettings,
    linking: "settings/project",
    options: settingsPage(),
  }),
  SettingsKeyboard: createNativeStackScreen({
    screen: LazySettingsKeyboardRouteScreen,
    linking: "settings/keyboard",
    options: settingsPage(),
  }),
  SettingsVoice: createNativeStackScreen({
    screen: LazySolusVoice,
    linking: { path: "settings/voice", alias: ["settings/microphone"] },
    options: settingsPage(),
  }),
  SettingsVoiceModels: createNativeStackScreen({
    screen: LazyVoiceModelSettings,
    options: SEARCH_SHEET_ROUTE,
  }),
  SettingsFollowUp: createNativeStackScreen({
    screen: LazySettingsFollowUpRouteScreen,
    linking: "settings/follow-ups",
    options: settingsPage(),
  }),
  SettingsScheduledTasks: createNativeStackScreen({
    screen: LazyScheduledSettings,
    linking: "settings/scheduled-tasks",
    options: {
      ...settingsPage(),
      headerTitleStyle: { fontSize: 16, fontWeight: "800" },
    },
  }),
  SettingsScheduledTaskNew: createNativeStackScreen({
    screen: LazyNewScheduledSettings,
    linking: "settings/scheduled-tasks/new",
    options: settingsPage(),
  }),
  SettingsScheduledTaskEdit: createNativeStackScreen({
    screen: LazyEditScheduledSettings,
    options: settingsPage(),
  }),
  SettingsScheduledTaskBranch: createNativeStackScreen({
    screen: LazyScheduledTaskBranchPickerRouteScreen,
    options: settingsPage(),
  }),
  SettingsScheduledTaskThread: createNativeStackScreen({
    screen: LazyScheduledTaskThreadPickerRouteScreen,
    options: settingsPage(),
  }),
  SettingsScheduledTaskModel: createNativeStackScreen({
    screen: LazyAutomationModelPicker,
    options: THREAD_SETTINGS_ROUTE,
  }),
  SettingsClientStorage: createNativeStackScreen({
    screen: LazySettingsClientStorageRouteScreen,
    linking: "settings/client-storage",
    options: settingsPage(),
  }),
  SettingsDiagnostics: createNativeStackScreen({
    screen: LazySettingsDiagnosticsRouteScreen,
    linking: "settings/diagnostics",
    options: settingsPage(),
  }),
  SettingsUsageAccount: createNativeStackScreen({
    screen: LazyUsageAccountSettings,
    options: settingsPage(),
  }),
  SettingsOpenSourceLicenses: createNativeStackScreen({
    screen: LazySettingsOpenSourceLicensesRouteScreen,
    linking: "settings/open-source-licenses",
    options: settingsPage(),
  }),
  SettingsOpenSourceLicense: createNativeStackScreen({
    screen: LazySettingsOpenSourceLicenseRouteScreen,
    linking: "settings/open-source-licenses/:entryKey",
    options: settingsPage(),
  }),
  SettingsUsage: createNativeStackScreen({
    screen: LazyUsageSettings,
    linking: "settings/usage",
    options: settingsPage(),
  }),
  SettingsAuth: createNativeStackScreen({
    screen: LazySolusAccount,
    linking: "settings/auth",
    options: { headerShown: false, presentation: "modal" },
  }),
  SettingsWaitlist: createNativeStackScreen({
    screen: LazySolusAccount,
    linking: "settings/waitlist",
    options: { headerShown: false, presentation: "modal" },
  }),
};

const THREAD_LINKING_PREFIX = "threads/:environmentId/:threadId";

export function workspaceLocationFromState(state: NavigationState) {
  const routes = state.routes.filter((route) => !isWorkspaceOverlayRoute(route.name));
  const effectiveState =
    routes.length > 0 && routes.length !== state.routes.length
      ? ({ ...state, routes, index: routes.length - 1 } as NavigationState)
      : state;
  const path = getPathFromState(effectiveState, navigationPathConfig);
  const route = effectiveState.routes[effectiveState.index];
  return {
    pathname: path.startsWith("/") ? path : `/${path}`,
    routeKey: route?.key,
    routeName: route?.name,
  };
}

export function rootPathnameFromState(state: NavigationState): string {
  const path = getPathFromState(state, navigationPathConfig);
  return path.startsWith("/") ? path : `/${path}`;
}

function RootStackLayout(props: {
  readonly children: React.ReactNode;
  readonly state: NavigationState;
}) {
  const pathname = rootPathnameFromState(props.state);
  const workspaceLocation = workspaceLocationFromState(props.state);
  const settingsOpen = settingsOpenIn(
    props.state.routes
      .slice(0, props.state.index + 1)
      .filter((route) => !isWorkspaceOverlayRoute(route.name)),
  );
  const draftRoute = props.state.routes.findLast(isDraftThreadRoute);
  const draftRouteOnTop =
    draftRoute !== undefined &&
    props.state.routes.findLast((route) => route.name === "Thread") === draftRoute;
  const draftParams = (
    draftRoute?.params as { draft?: { draftId?: string | string[] } } | undefined
  )?.draft;
  const routeDraftId = Array.isArray(draftParams?.draftId)
    ? draftParams.draftId[0]
    : draftParams?.draftId;

  return (
    <NewTaskFlowProvider
      active={draftRouteOnTop}
      flowKey={draftRoute === undefined ? undefined : newTaskFlowKey(draftRoute)}
      routeDraftId={routeDraftId}
    >
      <HardwareKeyboardCommandProvider pathname={pathname}>
        <ShowcaseReadyMarker />
        <SettingsEnvironmentFilterProvider open={settingsOpen}>
          <WorkspaceConnectionStatusProvider>
            <AndroidWorkspaceTabsProvider state={props.state}>
              <AdaptiveWorkspaceLayout
                pathname={workspaceLocation.pathname}
                workspaceRouteKey={workspaceLocation.routeKey}
                workspaceRouteName={workspaceLocation.routeName}
              >
                {props.children}
                <HardwareKeyboardCommandOverlay />
              </AdaptiveWorkspaceLayout>
            </AndroidWorkspaceTabsProvider>
          </WorkspaceConnectionStatusProvider>
        </SettingsEnvironmentFilterProvider>
      </HardwareKeyboardCommandProvider>
    </NewTaskFlowProvider>
  );
}

function NotFoundScreen() {
  const navigation = useNavigation();
  const screenBgStyle = StyleSheet.flatten(useResolveClassNames("bg-screen"));
  const primaryBgStyle = StyleSheet.flatten(useResolveClassNames("bg-primary"));
  const returnHomeButtonStyle = StyleSheet.flatten([
    {
      borderRadius: 999,
      paddingHorizontal: 20,
      paddingVertical: 14,
    },
    primaryBgStyle,
  ]);

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: 16,
        paddingHorizontal: 24,
        paddingVertical: 32,
      }}
      style={[{ flex: 1 }, screenBgStyle]}
    >
      <Text className="text-3xl font-t3-bold text-foreground" selectable>
        <T>Route not found</T>
      </Text>
      <Pressable
        style={returnHomeButtonStyle}
        onPress={() => navigation.dispatch(StackActions.replace("Home"))}
      >
        <Text className="text-base font-t3-bold text-primary-foreground">
          <T>Return home</T>
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const RootStackConfig = createWorkspaceStackNavigator({
  initialRouteName: "Home",
  UNSTABLE_router: workspaceDetailRouter,
  layout: (props) => <RootStackLayout {...props} />,
  screenOptions: { headerShown: false },
  screens: {
    ...(__DEV__
      ? {
          ComponentCatalog: createNativeStackScreen({
            screen: LazyComponentCatalogScreen,
            linking: "dev/components",
          }),
        }
      : {}),
    Home: createNativeStackScreen({
      screen: WorkspaceRootScreen,
      linking: "",
      listeners: ({ navigation }) => ({
        transitionStart: ({ data }) => recordHomeTransitionStart(data.closing),
        transitionEnd: ({ data }) => recordHomeTransitionEnd(data.closing, navigation.isFocused()),
        focus: recordHomeFocus,
      }),
      options: {
        ...pageRoute({ duoMinimize: "never", root: true }),
        contentStyle: { backgroundColor: "transparent" },
        ...compactBrandHeaderOptions,
      },
    }),
    PullRequest: createNativeStackScreen({
      screen: LazyPullRequestRouteScreen,
      linking: {
        path: "pull-requests/:environmentId/:projectId/:repository/:number",
        parse: { number: Number },
      },
      options: pageRoute({ duoMinimize: "never" }),
    }),
    PullRequestGuideStop: createNativeStackScreen({
      screen: LazyPullRequestGuideStopScreen,
      options: pageRoute(),
    }),
    PullRequestFile: createNativeStackScreen({
      screen: LazyPullRequestFileRouteScreen,
      options: pageRoute(),
    }),
    PullRequestFiles: createNativeStackScreen({
      screen: LazyPullRequestFilesSheet,
      options: sheetRoute({ detent: 0.6 }),
    }),
    PullRequestReviewers: createNativeStackScreen({
      screen: LazyPullRequestReviewersScreen,
      options: sheetRoute({ detent: 0.75, itemStyle: "editor", duoMinimize: "never" }),
    }),
    PullRequestLabels: createNativeStackScreen({
      screen: LazyPullRequestLabelsScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    PullRequestFilterSearch: createNativeStackScreen({
      screen: LazyPullRequestFilterSearchScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    PullRequestDiscussion: createNativeStackScreen({
      screen: LazyPullRequestDiscussionScreen,
      options: pageRoute(),
    }),
    PullRequestInlineComment: createNativeStackScreen({
      screen: LazyPullRequestInlineCommentScreen,
      options: sheetRoute({ detent: 0.75, android: "fullScreen" }),
    }),
    PullRequestReview: createNativeStackScreen({
      screen: LazyPullRequestReviewSheet,
      options: sheetRoute({ detent: 0.75, androidFit: true }),
    }),
    PullRequestEdit: createNativeStackScreen({
      screen: LazyPullRequestEditScreen,
      options: sheetRoute({ detent: 0.75, androidFit: true }),
    }),
    Issue: createNativeStackScreen({
      screen: LazyIssueRouteScreen,
      linking: "issues/:environmentId/:projectId/:tracker/:scope/:issueKey",
      options: pageRoute({ duoMinimize: "never" }),
    }),
    IssueEdit: createNativeStackScreen({
      screen: LazyIssueEditScreen,
      options: sheetRoute({ detent: 0.75, androidFit: true }),
    }),
    IssueLabels: createNativeStackScreen({
      screen: LazyIssueLabelsScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    IssueAssignees: createNativeStackScreen({
      screen: LazyIssueAssigneesScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    IssueFilterSearch: createNativeStackScreen({
      screen: LazyIssueFilterSearchScreen,
      options: SEARCH_SHEET_ROUTE,
    }),
    Thread: createNativeStackScreen({
      screen: ThreadRouteScreen,
      linking: { path: "threads/:environmentId?/:threadId?", alias: ["new/draft"] },
      options: pageRoute({ duoMinimize: "onScrollUp" }),
    }),
    NewTaskProject: createNativeStackScreen({
      screen: LazyNewTaskRouteScreen,
      linking: { path: "new", alias: ["new/project"] },
      options: pageRoute(),
    }),
    NewTaskEnvironment: createNativeStackScreen({
      linking: "new/draft/environment",
      screen: LazyNewTaskEnvironmentPickerRouteScreen,
      options: pageRoute(),
    }),
    NewTaskBranch: createNativeStackScreen({
      linking: "new/draft/branch",
      screen: LazyNewTaskBranchPickerRouteScreen,
      options: pageRoute(),
    }),
    NewTaskRepositories: createNativeStackScreen({
      linking: "new/draft/repositories",
      screen: LazyNewTaskRepositoriesPickerRouteScreen,
      options: pageRoute(),
    }),
    AddProject: createNativeStackScreen({
      linking: "new/add-project",
      screen: LazyAddProjectSourceRoute,

      options: pageRoute(),
    }),
    AddProjectRepository: createNativeStackScreen({
      linking: "new/add-project/repository",
      screen: LazyAddProjectRepositoryRoute,
      options: pageRoute(),
    }),
    AddProjectDestination: createNativeStackScreen({
      linking: "new/add-project/destination",
      screen: LazyAddProjectDestinationRoute,
      options: pageRoute(),
    }),
    AddProjectLocal: createNativeStackScreen({
      linking: "new/add-project/local",
      screen: LazyAddProjectLocalRoute,
      options: pageRoute(),
    }),
    AddProjectNew: createNativeStackScreen({
      linking: "new/add-project/new",
      screen: LazyAddProjectNewRoute,
      options: pageRoute(),
    }),
    NewTaskFiles: createNativeStackScreen({
      linking: "new/draft/files",
      screen: LazyThreadFilesTreeScreen,
      options: pageRoute({ header: "solid" }),
    }),
    NewTaskFile: createNativeStackScreen({
      linking: fileRouteLinking("new/draft/files"),
      screen: LazyThreadFileScreen,
      options: pageRoute({ header: "solid" }),
    }),
    NewTaskAttachment: createNativeStackScreen({
      screen: LazyAttachmentFileScreen,
      linking: "new/draft/attachments/:attachmentId",
      options: pageRoute({ header: "solid" }),
    }),
    NewTaskThreadSettings: createNativeStackScreen({
      screen: LazySolusThreadSettings,
      linking: "new/draft/settings",
      options: THREAD_SETTINGS_ROUTE,
    }),
    ThreadTerminal: createNativeStackScreen({
      screen: LazyThreadTerminalRouteScreen,
      linking: `${THREAD_LINKING_PREFIX}/terminal`,
      options: pageRoute({ header: "solid" }),
    }),
    ThreadInspectorFullscreen: createNativeStackScreen({
      screen: FullscreenThreadRouteScreen,
      options: modalRoute({ header: "glass", itemStyle: "editor", duoMinimize: "onScrollUp" }),
    }),
    ThreadDevicePreview: createNativeStackScreen({
      screen: LazyDevicePreviewRouteScreen,
      linking: `${THREAD_LINKING_PREFIX}/devices`,
      options: immersiveRoute({ hideSystemBars: true }),
    }),
    ThreadBrowserPreview: createNativeStackScreen({
      screen: LazyBrowserPreviewRouteScreen,
      linking: `${THREAD_LINKING_PREFIX}/browser`,
      options: immersiveRoute({ fullWidth: true }),
    }),
    ThreadLocalPreview: createNativeStackScreen({
      screen: LazyLocalPreviewRouteScreen,
      linking: "environments/:environmentId/local-preview",
      options: immersiveRoute({ fullWidth: true }),
    }),
    ThreadRunningServers: createNativeStackScreen({
      screen: LazyThreadRunningServersSheet,
      options: sheetRoute({ detent: 0.55 }),
    }),
    ThreadReview: createNativeStackScreen({
      screen: LazyReviewSheet,
      linking: `${THREAD_LINKING_PREFIX}/review`,
      options: pageRoute(),
    }),
    ThreadReviewComment: createNativeStackScreen({
      screen: LazyReviewCommentComposerSheet,
      linking: `${THREAD_LINKING_PREFIX}/review-comment`,
      options: sheetRoute({ detent: 0.55, android: "fullScreen" }),
    }),
    ThreadFiles: createNativeStackScreen({
      screen: LazyThreadFilesTreeScreen,
      linking: `${THREAD_LINKING_PREFIX}/files`,
      options: pageRoute(),
    }),
    ThreadFile: createNativeStackScreen({
      screen: LazyThreadFileScreen,
      linking: fileRouteLinking(`${THREAD_LINKING_PREFIX}/files`),
      options: pageRoute(),
    }),
    ThreadMcpApp: createNativeStackScreen({
      screen: LazyMcpAppFullscreenScreen,
      linking: `${THREAD_LINKING_PREFIX}/apps/:itemId`,
      options: { ...modalRoute({ header: "solid" }), gestureEnabled: false },
    }),
    ThreadAttachment: createNativeStackScreen({
      screen: LazyAttachmentFileScreen,
      linking: `${THREAD_LINKING_PREFIX}/attachments/:attachmentId`,
      options: pageRoute({ header: "solid" }),
    }),
    ThreadSettingsSheet: createNativeStackScreen({
      screen: LazySolusThreadSettings,
      options: THREAD_SETTINGS_ROUTE,
    }),
    ThreadWorkspace: createNativeStackScreen({
      screen: LazyThreadWorkspaceSheet,
      options: sheetRoute({ detent: 0.75, androidMaxDetent: 0.95 }),
    }),
    ThreadQueue: createNativeStackScreen({
      screen: LazyThreadQueueSheet,
      options: sheetRoute({ detent: 0.65, androidMaxDetent: 0.95 }),
    }),
    ThreadBackgroundWork: createNativeStackScreen({
      screen: LazyThreadBackgroundWorkSheet,
      options: sheetRoute({ detent: 0.5, androidMaxDetent: 0.9 }),
    }),
    ProviderAgentTranscript: createNativeStackScreen({
      screen: LazyProviderAgentTranscript,
      options: sheetRoute({ detent: 0.9, android: "fullScreen" }),
    }),
    ThreadAgents: createNativeStackScreen({
      screen: LazyThreadAgentsSheet,
      options: sheetRoute({ detent: 0.5, androidMaxDetent: 0.9 }),
    }),
    LinkedThread: createNativeStackScreen({
      screen: LazyLinkedThreadSheet,
      options: sheetRoute({ detent: 0.9, android: "fullScreen" }),
    }),
    LinkedThreadFullscreen: createNativeStackScreen({
      screen: LazyLinkedThreadSheet,
      options: modalRoute({ header: "glass", itemStyle: "editor", duoMinimize: "onScrollUp" }),
    }),
    ThreadGuestShare: createNativeStackScreen({
      screen: LazyThreadGuestShareSheet,
      options: sheetRoute({ detent: 0.5 }),
    }),
    GitOverview: createNativeStackScreen({
      screen: LazyGitOverviewSheet,
      linking: `${THREAD_LINKING_PREFIX}/git`,
      options: sheetRoute({ detent: 0.55 }),
    }),
    ThreadPullRequests: createNativeStackScreen({
      screen: LazyThreadPullRequestsSheet,
      linking: `${THREAD_LINKING_PREFIX}/pull-requests`,
      options: sheetRoute({ detent: 0.55 }),
    }),
    GitCommit: createNativeStackScreen({
      screen: LazyGitCommitSheet,
      linking: `${THREAD_LINKING_PREFIX}/git/commit`,
      options: sheetRoute({ detent: 0.8, androidFit: true }),
    }),
    GitBranches: createNativeStackScreen({
      screen: LazyCheckoutBranches,
      linking: `${THREAD_LINKING_PREFIX}/git/branches`,
      options: sheetRoute({ detent: 0.55, androidFit: true }),
    }),
    GitConfirm: createNativeStackScreen({
      screen: LazyGitConfirmSheet,
      linking: `${THREAD_LINKING_PREFIX}/git-confirm`,
      options: sheetRoute({ detent: 0.55, maxDetent: 0.7, androidFit: true }),
    }),
    ...SETTINGS_SCREENS,
    SettingsLegal: createNativeStackScreen({
      screen: LazySettingsLegalRouteScreen,
      linking: "settings/legal",
      options: modalRoute({ header: "solid" }),
    }),
    ConnectOnboarding: createNativeStackScreen({
      screen: LazyConnectionsNewRouteScreen,
      linking: "connect-onboarding",
      options: sheetRoute({
        header: "solid",
        detent: 0.6,
        androidMaxDetent: 0.95,
      }),
    }),
    Connections: createNativeStackScreen({
      screen: LazyConnectionsSolusHosts,
      linking: "connections",
      options: sheetRoute({ detent: 0.55, maxDetent: 0.7, android: "card" }),
    }),
    ConnectionsNew: createNativeStackScreen({
      screen: LazyConnectionsNewRouteScreen,
      linking: "connections/new",
      options: sheetRoute({ detent: 0.55, maxDetent: 0.7 }),
    }),
    NotFound: createNativeStackScreen({
      screen: NotFoundScreen,
      linking: "*",
    }),
  },
});

function GuardedScreenLayout(props: {
  readonly children: ReactNode;
  readonly route: { readonly name: string; readonly params?: object | undefined };
}) {
  return (
    <RenderErrorBoundary
      resetKeys={[props.route.params]}
      renderFallback={(fallback) => (
        <ScreenRenderFallback {...fallback} routeName={props.route.name} />
      )}
    >
      {props.children}
    </RenderErrorBoundary>
  );
}

function ScreenRenderFallback(props: RenderFailureProps & { readonly routeName: string }) {
  const navigation = useNavigation();
  const gt = useGT();
  const exit = navigation.canGoBack()
    ? { label: gt("Go back"), onPress: () => navigation.goBack() }
    : props.routeName === "Home"
      ?
        {
          label: gt("Open settings"),
          onPress: () => openSettings(navigation, DEFAULT_SETTINGS_PAGE),
        }
      : {
          label: gt("Return home"),
          onPress: () => navigation.dispatch(StackActions.replace("Home")),
        };

  return <RenderFailureView {...props} exit={exit} />;
}

registerPresentedRoutes(
  Object.entries(RootStackConfig.config.screens ?? {}).flatMap(([name, screen]) => {
    const options = (screen as { readonly options?: unknown }).options;
    return options && typeof options === "object" && isPresentedRoute(options) ? [name] : [];
  }),
);

export const RootStack = RootStackConfig.with(function AdaptiveRootStack({ Navigator }) {
  const { width, height } = useWindowDimensions();
  const nativeMetrics = useNativeLayoutMetrics();
  const usesSplitView = deriveLayout({ width, height, nativeMetrics }).usesSplitView;
  const resolve = useMessages();

  /* oxlint-disable react/no-unstable-nested-components -- React Navigation invokes screenLayout as a render callback. */
  return (
    <Navigator
      screenLayout={(props) => <GuardedScreenLayout {...props} />}
      screenOptions={({ route, navigation, theme }) => {
        const title =
          route.name === "Home"
            ? getCompactBrandHeaderOptions(undefined, resolve).title
            : ROUTE_TITLES[route.name] === undefined
              ? undefined
              : resolve(ROUTE_TITLES[route.name]);
        return {
          ...(title === undefined ? {} : { title }),
          ...(Platform.OS === "ios" ? { statusBarStyle: theme.dark ? "light" : "dark" } : {}),
          ...(Platform.OS === "android"
            ? {
                animation: androidWorkspaceDestinationAnimation(
                  route,
                  navigation.getState().routes,
                  usesSplitView,
                ),
              }
            : {}),
        };
      }}
    />
  );

  /* oxlint-enable react/no-unstable-nested-components */
});

type RootStackType = typeof RootStack;

const navigationPathConfig = {
  screens: createPathConfigForStaticNavigation(RootStack) ?? {},
};

declare module "@react-navigation/native" {
  interface RootNavigator extends RootStackType {}
}
