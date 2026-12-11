import type { NotificationResponse } from "expo-notifications";

function reportFailure(
  operation: "read" | "route" | "clear",
  cause: unknown,
  notificationId?: string,
): void {
  console.error(`Failed to ${operation} the last notification response.`, {
    notificationId,
    cause,
  });
}

export async function consumeLastAgentNotificationResponse(input: {
  readonly getLastResponse: () => Promise<NotificationResponse | null>;
  readonly clearLastResponse: () => Promise<void>;
  readonly handleResponse: (response: NotificationResponse) => void;
}): Promise<void> {
  let response: NotificationResponse | null;
  try {
    response = await input.getLastResponse();
  } catch (cause) {
    reportFailure("read", cause);
    return;
  }

  if (!response) {
    return;
  }

  try {
    input.handleResponse(response);
  } catch (cause) {
    reportFailure("route", cause, response.notification.request.identifier);
    return;
  }

  try {
    await input.clearLastResponse();
  } catch (cause) {
    reportFailure("clear", cause, response.notification.request.identifier);
  }
}
