import { z } from "zod";

const optionalText = z.string().optional().catch(undefined);

const notificationResponseSchema = z.object({
  notification: z.object({
    request: z.object({
      identifier: optionalText,
      content: z
        .object({
          data: z
            .object({ deepLink: optionalText, environmentId: optionalText, threadId: optionalText })
            .optional()
            .catch(undefined),
        })
        .optional()
        .catch(undefined),
    }),
  }),
});

function encodeThreadDeepLink(input: {
  readonly environmentId: string;
  readonly threadId: string;
}): string | null {
  if (input.environmentId.length === 0 || input.threadId.length === 0) {
    return null;
  }
  try {
    return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
  } catch {
    return null;
  }
}

function normalizeThreadDeepLink(value: string): string | null {
  if (
    value.trim() !== value ||
    value.startsWith("//") ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }

  const parts = value.split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "threads") {
    return null;
  }

  try {
    return encodeThreadDeepLink({
      environmentId: decodeURIComponent(parts[2] ?? ""),
      threadId: decodeURIComponent(parts[3] ?? ""),
    });
  } catch {
    return null;
  }
}

export function threadDeepLinkOnScreen(pathname: string): string | null {
  const match = /^\/threads\/([^/]+)\/([^/]+)(?:\/|$)/.exec(pathname);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return `/threads/${match[1]}/${match[2]}`;
}

export function extractAgentNotificationDeepLink(response: unknown): string | null {
  const data = notificationResponseSchema.safeParse(response).data?.notification.request.content
    ?.data;
  if (data?.deepLink !== undefined) {
    const normalizedDeepLink = normalizeThreadDeepLink(data.deepLink);
    if (normalizedDeepLink) {
      return normalizedDeepLink;
    }
  }

  if (data?.environmentId !== undefined && data.threadId !== undefined) {
    return encodeThreadDeepLink({ environmentId: data.environmentId, threadId: data.threadId });
  }
  return null;
}

export function routeAgentNotificationResponseOnce(input: {
  readonly handledResponseIds: Set<string>;
  readonly response: unknown;
  readonly navigate: (deepLink: string) => void;
}): void {
  const responseId = notificationResponseSchema.safeParse(input.response).data?.notification.request
    .identifier;
  if (responseId && input.handledResponseIds.has(responseId)) {
    return;
  }
  const deepLink = extractAgentNotificationDeepLink(input.response);
  if (deepLink) {
    input.navigate(deepLink);
  }
  if (responseId) {
    input.handledResponseIds.add(responseId);
  }
}
