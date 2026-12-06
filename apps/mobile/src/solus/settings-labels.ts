import type {
  AppNoticeEvent,
  NotificationChannel,
  SessionNotificationEvent,
} from "@solus/contracts/notification-types";
import type {
  ArtifactChipSize,
  RateLimitBehavior,
  ResponseStreamingMode,
} from "@solus/contracts/settings";
import type { DocumentSyncState } from "@solus/client-core/document-sync";
import type { AppearanceMode } from "@solus-mobile/features/settings/appearance";


export const APPEARANCE_LABELS = {
  system: "System",
  light: "Light",
  dark: "Dark",
} as const satisfies Record<AppearanceMode, string>;

export const STREAMING_CHOICES: readonly {
  mode: ResponseStreamingMode;
  label: string;
  description: string;
}[] = [
  {
    mode: "paragraph",
    label: "Streaming",
    description: "Show paragraphs and code blocks as they finish.",
  },
  { mode: "buffered", label: "Buffered", description: "Wait for each segment." },
];

export const ARTIFACT_CHIP_SIZE_CHOICES: readonly { size: ArtifactChipSize; label: string }[] = [
  { size: "small", label: "Small" },
  { size: "medium", label: "Medium" },
  { size: "large", label: "Large" },
];

export const RATE_LIMIT_CHOICES: readonly { mode: RateLimitBehavior; label: string }[] = [
  { mode: "ask", label: "Ask" },
  { mode: "queue", label: "Queue" },
  { mode: "stop", label: "Stop" },
  { mode: "continue", label: "Continue" },
];

export const NOTIFICATION_CHANNEL_LABELS = {
  system: "System notifications",
  sound: "Sound",
  toast: "In-app banners",
} as const satisfies Record<NotificationChannel, string>;

export const SESSION_EVENT_LABELS = {
  needs_approval: "Needs approval",
  question: "Asks a question",
  plan_ready: "Plan ready",
  turn_finished: "Turn finished",
  session_failed: "Session failed",
  work_created: "Work created",
  task_created: "Task created",
  automation_saved: "Automation saved",
  agent_conversation: "Agents talking to each other",
} as const satisfies Record<SessionNotificationEvent, string>;

export const APP_NOTICE_LABELS = {
  review_guide_ready: "Review guide ready",
  review_lens_ready: "Review lens ready",
  work_review: "Review requested on a work",
  update_available: "Update available",
  teammate_presence: "Teammate joins a session",
  share_revoked: "Share revoked",
} as const satisfies Record<AppNoticeEvent, string>;

export const SYNC_STATE_LABELS = {
  "signed-out": "Signed out",
  paused: "Sync paused. Sign in again.",
  loading: "Checking…",
  synced: "Synced",
  pending: "Waiting to send",
  offline: "Offline",
  conflict: "Needs your choice",
  error: "Not synced",
} as const satisfies Record<DocumentSyncState, string>;
