import { Linking } from "react-native";

export type ExternalUrlTarget =
  | "file-preview"
  | "markdown-link"
  | "pull-request"
  | "provider-auth"
  | "mcp-app"
  | "secret-request"
  | "external-link";

export type ExternalUrlOpenError = Error & {
  readonly _tag: "ExternalUrlOpenError";
  readonly target: ExternalUrlTarget;
  readonly scheme: string;
  readonly host?: string;
};

export function ExternalUrlOpenError(fields: {
  readonly target: ExternalUrlTarget;
  readonly scheme: string;
  readonly host?: string;
  readonly cause: unknown;
}): ExternalUrlOpenError {
  return Object.assign(
    new Error(`Failed to open ${fields.target} URL with the ${fields.scheme} scheme.`, {
      cause: fields.cause,
    }),
    {
      name: "ExternalUrlOpenError",
      _tag: "ExternalUrlOpenError" as const,
      target: fields.target,
      scheme: fields.scheme,
      ...(fields.host === undefined ? {} : { host: fields.host }),
    },
  );
}

function externalUrlMetadata(url: string): { readonly scheme: string; readonly host?: string } {
  try {
    const parsed = new URL(url);
    return {
      scheme: parsed.protocol.replace(/:$/, "") || "unknown",
      host: parsed.hostname || undefined,
    };
  } catch {
    return {
      scheme: /^([a-z][a-z\d+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? "unknown",
    };
  }
}

export async function tryOpenExternalUrl(
  url: string,
  target: ExternalUrlTarget = "external-link",
): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch (cause) {
    const error = ExternalUrlOpenError({ target, ...externalUrlMetadata(url), cause });
    console.error(error.message, {
      _tag: error._tag,
      target: error.target,
      scheme: error.scheme,
      host: error.host,
      stack: error.stack,
    });
    return false;
  }
}

export async function tryOpenWebLink(
  url: string,
  target: ExternalUrlTarget = "external-link",
): Promise<boolean> {
  return /^(?:https?|mailto|tel):/i.test(url) && (await tryOpenExternalUrl(url, target));
}
