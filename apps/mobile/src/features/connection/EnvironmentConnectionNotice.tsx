import type { HostReadinessState } from "@solus/client-core/host-readiness";
import {
  hostConnectionNotice,
  type HostNoticeResource,
} from "@solus-mobile/features/hosts/lib/host-connection-notice";

import { HostConnectionNoticeView } from "./HostConnectionNotice";

export function EnvironmentConnectionNotice(props: {
  readonly environmentLabel: string;
  readonly readiness: HostReadinessState;
  readonly resource: HostNoticeResource;
  readonly onRetry: () => void;
}) {
  const notice = hostConnectionNotice(props.readiness, props.environmentLabel, props.resource);
  if (notice === null) return null;
  return <HostConnectionNoticeView notice={notice} onAction={props.onRetry} />;
}
