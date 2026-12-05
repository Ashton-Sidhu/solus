import {
  type PullRequestAction,
  type PullRequestReviewVerdict,
  type RepositoryIdentity,
  secretSetting,
  SettingsSecretValue,
  SourceControlProviderKind,
  type SourceControlProviderInfo,
  TrimmedNonEmptyString,
  TrimmedString,
} from "@t3tools/contracts";
import {
  canonicalRepositoryPath,
  normalizeGitRemoteUrl,
  parseGitRemoteRepository,
} from "@t3tools/shared/git";
import { userlessScpRemoteHost } from "@t3tools/shared/sourceControl";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

export interface ChangeRequestLink {
  readonly host: string;
  readonly repository: string;
  readonly number: number;
  readonly authority?: string;
}

export interface IssueLink {
  readonly host: string;
  readonly scope: string;
  readonly scopeAlias?: string;
  readonly key: string;
}

export interface ParsedChangeRequestUrl extends ChangeRequestLink {
  readonly repositoryUrl: string;
}

export interface CommitLink {
  readonly host: string;
  readonly repository: string;
  readonly sha: string;
  readonly authority?: string;
}

export interface CommitUrlInput extends Omit<ChangeRequestUrlInput, "number"> {
  readonly sha: string;
}

export interface ChangeRequestTerminology {
  readonly shortLabel: string;
  readonly shortLabelWithArticle: string;
  readonly singular: string;
  readonly plural: string;
}

export interface ChangeRequestUrlInput {
  readonly host: string;
  readonly repository: string;
  readonly number: number;
  readonly remoteUrl?: string | undefined;
  readonly webUrl?: string | undefined;
}

export type ChangeRequestProjectIdentity = Pick<
  RepositoryIdentity,
  "canonicalKey" | "locator" | "webUrl" | "displayName" | "owner" | "name"
>;

export type ChangeRequestHostIdentity =
  | {
      readonly canonicalKey?: string | undefined;
      readonly locator?: { readonly remoteUrl: string } | undefined;
      readonly webUrl?: string | undefined;
    }
  | null
  | undefined;

export type RepositorySelectorIdentity = Pick<
  RepositoryIdentity,
  "provider" | "displayName" | "owner" | "name"
>;

export type IssueScopeIdentity = RepositorySelectorIdentity &
  Partial<Pick<RepositoryIdentity, "canonicalKey">>;

export interface IssueBinding {
  readonly tracker: SourceControlProviderKind;
  readonly host: string;
  readonly scope: string;
}

export interface GitRemoteHost {
  readonly remoteUrl: string;
  readonly host: string;
  readonly hostname: string;
}

export interface ChangeRequestCheckoutInput {
  readonly number: number;
  readonly headBranch: string;
  readonly headRepositoryNameWithOwner?: string | null | undefined;
  readonly repositoryUrl?: string | null | undefined;
}

export interface SourceControlMediaUrl {
  readonly fetchUrl: string;
  readonly fileName: string;
  readonly kind?: "image" | "video";
  readonly immutable?: true;
}

export interface ReferenceAutolink {
  readonly index: number;
  readonly text: string;
  readonly label: string;
  readonly url: string;
  readonly kind: "reference" | "commit" | "mention";
}

export interface SourceControlIcon {
  readonly viewBox: string;
  readonly gradients?: ReadonlyArray<SourceControlIconGradient>;
  readonly paths: ReadonlyArray<SourceControlIconPath>;
}

export interface SourceControlIconGradient {
  readonly id: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly transform?: string;
  readonly stops: ReadonlyArray<{
    readonly offset: number;
    readonly color: string;
    readonly opacity?: number;
  }>;
}

export type SourceControlIconPaint = string | { readonly gradient: string };

export interface SourceControlIconPath {
  readonly d: string;
  readonly fill?: SourceControlIconPaint;
  readonly fillRule?: "evenodd" | "nonzero";
  readonly fillOpacity?: number;
  readonly stroke?: string;
  readonly strokeWidth?: number;
}

export function isMonochromeSourceControlIcon(icon: SourceControlIcon): boolean {
  return icon.paths.every(
    (path) =>
      (path.fill === undefined || path.fill === "currentColor") &&
      (path.stroke === undefined || path.stroke === "currentColor"),
  );
}

export interface SourceControlHostCredentials {
  readonly cliName: string;
  readonly cliLabel: string;
  readonly loginCommand: string;
  readonly tokenEnvVar: string;
  readonly tokenAccess: string;
  readonly newTokenUrl: (host: string) => string;
  readonly appSignIn?: SourceControlAppSignIn;
}

export interface SourceControlAppSignIn {
  readonly appName: string;
  readonly hosts: ReadonlyArray<string>;
  readonly installUrl: string;
  readonly revokeUrl: string;
}

export const SourceControlHostName = TrimmedNonEmptyString.pipe(
  Schema.decodeTo(Schema.String, SchemaTransformation.toLowerCase()),
);

export const HostAccountChoice = Schema.Struct({
  account: Schema.optionalKey(TrimmedNonEmptyString),
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type HostAccountChoice = typeof HostAccountChoice.Type;

export const hostCredentialSettingsFields = {
  hosts: Schema.Record(SourceControlHostName, HostAccountChoice).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
    Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
  ),
  tokens: Schema.Record(SourceControlHostName, SettingsSecretValue).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
    secretSetting,
    Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
  ),
  signIns: Schema.Record(SourceControlHostName, TrimmedString).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
    secretSetting,
    Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
  ),
};

export const HostCredentialSettings = Schema.Struct(hostCredentialSettingsFields);
export type HostCredentialSettings = typeof HostCredentialSettings.Type;

export interface SourceControlDefinition {
  readonly kind: SourceControlProviderKind;
  readonly label: string;
  readonly pickerLabel: string;
  readonly icon: SourceControlIcon | null;
  readonly searchKeywords?: ReadonlyArray<string>;
  readonly credentials?: SourceControlHostCredentials;
  readonly changeRequest: ChangeRequestTerminology;
  readonly repositoryPathHint: string;
  readonly publicHost: string | null;
  readonly publishDescription: string;
  readonly publishHost: (signedInHost: string | null) => string;
  readonly newRepositoryOwner: (account: string | null) => { readonly owner: string | null } | null;
  readonly defaultCloneTransport: "https" | "ssh";
  readonly changeRequestUrl: (input: ChangeRequestUrlInput) => string | null;
  readonly commitUrl?: (input: CommitUrlInput) => string | null;
  readonly parseCommitUrl?: (url: URL, known: boolean) => CommitLink | null;
  readonly parseChangeRequestUrl: (url: URL) => ParsedChangeRequestUrl | null;
  readonly parseIssueUrl?: (url: URL, known: boolean) => IssueLink | null;
  readonly repositoryUrlFromPage?: (url: URL, known: boolean) => string | null;
  readonly changeRequestUrlFromReferenceAutolink: (url: URL) => string | null;
  readonly changeRequestActions: ReadonlySet<PullRequestAction>;
  readonly checkoutCommand: (changeRequest: ChangeRequestCheckoutInput) => string | null;
  readonly changeRequestCloseCommand?: RegExp;
  readonly changeRequestCreateCommand?: RegExp;
  readonly authorProfileUrl: (login: string, repositoryUrl: string) => string | null;
  readonly referenceAutolinks?: (
    text: string,
    repositoryUrl: string,
  ) => ReadonlyArray<ReferenceAutolink>;
  readonly hardLineBreaks?: boolean;
  readonly changeRequestChecksUrl?: (changeRequestUrl: string) => string;
  readonly changeRequestActionsWhenUnreported?: ReadonlySet<PullRequestAction>;
  readonly changeRequestListScope?: "host" | "repository";
  readonly reviewSummaryRequired: (verdict: PullRequestReviewVerdict) => boolean;
  readonly checkoutCommandArgument: (input: string) => string | null;
  readonly isChangeRequestReference: (url: string) => boolean;
  readonly isChangeRequestInRepository: (
    identity: ChangeRequestProjectIdentity,
    link: ChangeRequestLink | CommitLink,
  ) => boolean;
  readonly canReadChangeRequestOnHost: (
    identity: ChangeRequestProjectIdentity,
    link: ChangeRequestLink,
  ) => boolean;
  readonly checkoutChangeRequestHost: (identity: ChangeRequestProjectIdentity) => string | null;
  readonly changeRequestHeadRef?: (number: number) => string;
  readonly recognizeRemote: (remote: GitRemoteHost) => SourceControlProviderInfo | null;
  readonly changeRequestHost?: (identity: ChangeRequestHostIdentity) => string;
  readonly repositorySelector?: (identity: RepositorySelectorIdentity) => string | null;
  readonly issueScope?: (identity: IssueScopeIdentity) => string | null;
  readonly repositoryKeyFromRemote?: (key: string) => string | null;
  readonly canonicalRepositoryKey?: (key: string) => string | null;
  readonly mediaUrl?: (url: URL) => SourceControlMediaUrl | null;
  readonly rawFileUrl?: (input: {
    readonly repositoryUrl: string;
    readonly sha: string;
    readonly path: string;
  }) => string | null;
  readonly settings?: SourceControlHostSettingsSchema;
}

export type SourceControlHostSettingsSchema = {
  readonly fields: Readonly<Record<string, Schema.Top>>;
} & Schema.Decoder<object>;

const FULL_COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu;

export function parseCommitPath(url: URL, route: RegExp): CommitLink | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const match = route.exec(url.pathname);
  const repository = match?.[1];
  const sha = match?.[2];
  return repository && sha && FULL_COMMIT_SHA.test(sha)
    ? {
        host: url.hostname.toLowerCase(),
        repository: canonicalRepositoryPath(repository),
        sha: sha.toLowerCase(),
        ...(url.port ? { authority: url.host.toLowerCase() } : {}),
      }
    : null;
}

export function buildCommitUrl(
  { host, repository, sha, remoteUrl, webUrl }: CommitUrlInput,
  route: string,
): string | null {
  if (!repository || !FULL_COMMIT_SHA.test(sha)) return null;
  try {
    const url = new URL(webUrl || `${remoteWebOrigin(host, remoteUrl)}/${repository}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.pathname = changeRequestUrlBelow(url.pathname, `${route}/${sha.toLowerCase()}`);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function parseChangeRequestPath(url: URL, route: RegExp): ParsedChangeRequestUrl | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const match = route.exec(url.pathname);
  const repository = match?.[1];
  const number = Number(match?.[2]);
  return repository && Number.isSafeInteger(number) && number > 0
    ? {
        host: url.hostname.toLowerCase(),
        repository: canonicalRepositoryPath(repository),
        number,
        repositoryUrl: `${url.origin}/${repository}`,
      }
    : null;
}

export function parseIssuePath(url: URL, route: RegExp): IssueLink | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const match = route.exec(url.pathname);
  const scope = match?.[1];
  const number = Number(match?.[2]);
  return scope && Number.isSafeInteger(number) && number > 0
    ? { host: url.hostname.toLowerCase(), scope: scope.toLowerCase(), key: String(number) }
    : null;
}

export function repositoryUrlFromPagePath(url: URL, route: RegExp): string | null {
  const repository = route.exec(url.pathname)?.[1];
  if (!repository) return null;
  const repositoryUrl = new URL(url);
  repositoryUrl.pathname = `/${repository}`;
  repositoryUrl.search = "";
  repositoryUrl.hash = "";
  return repositoryUrl.href;
}

export function changeRequestUrlBelow(webUrl: string, route: string): string {
  return `${webUrl.replace(/\/+$/u, "")}/${route}`;
}

export function remoteWebOrigin(host: string, remoteUrl: string | undefined): string {
  try {
    const remote = new URL(remoteUrl ?? "");
    if (
      (remote.protocol === "http:" || remote.protocol === "https:") &&
      (remote.hostname.toLowerCase() === host.toLowerCase() ||
        remote.host.toLowerCase() === host.toLowerCase())
    ) {
      return remote.origin;
    }
  } catch {
  }
  return `https://${host}`;
}

export function defineSourceControl<const Definition extends SourceControlDefinition>(
  definition: Definition,
): Definition {
  return definition;
}

export function isChangeRequestAuthorityOfProject(
  identity: ChangeRequestProjectIdentity,
  link: ChangeRequestLink | CommitLink,
): boolean {
  if (link.authority === undefined) return true;
  try {
    const remote = new URL(identity.locator.remoteUrl);
    if (remote.protocol === "http:" || remote.protocol === "https:") {
      return remote.host.toLowerCase() === link.authority;
    }
  } catch {
  }
  return true;
}

export function projectChangeRequestHost<const Kind extends string | undefined>(
  identity: ChangeRequestHostIdentity,
  kind: Kind,
): string | Kind {
  const host = identity?.canonicalKey?.split("/")[0]?.trim();
  return host === undefined || host.length === 0 ? kind : host.toLowerCase();
}

export function isChangeRequestOnProjectHost(
  projectHost: string,
  identity: ChangeRequestProjectIdentity,
  link: ChangeRequestLink | CommitLink,
): boolean {
  if (!isChangeRequestAuthorityOfProject(identity, link)) return false;
  return projectHost === link.host.toLowerCase() || projectHost === link.authority;
}

function projectRepositoryPath(identity: ChangeRequestProjectIdentity): string | null {
  return (
    identity.displayName ??
    (identity.owner && identity.name ? `${identity.owner}/${identity.name}` : null)
  );
}

export function isChangeRequestInProjectRepository(
  projectHost: string,
  identity: ChangeRequestProjectIdentity,
  link: ChangeRequestLink | CommitLink,
): boolean {
  const repository = projectRepositoryPath(identity);
  return (
    repository !== null &&
    canonicalRepositoryPath(repository) === canonicalRepositoryPath(link.repository) &&
    isChangeRequestOnProjectHost(projectHost, identity, link)
  );
}

const SCP_REMOTE = /^[a-zA-Z0-9._-]+@([^:/]+):/;

export function parseGitRemoteHost(remoteUrl: string): GitRemoteHost | null {
  const trimmed = remoteUrl.trim();
  if (trimmed.length === 0) return null;
  let host: string;
  const scpHost = SCP_REMOTE.exec(trimmed)?.[1] ?? userlessScpRemoteHost(trimmed);
  if (scpHost) {
    host = scpHost.toLowerCase();
  } else {
    try {
      const url = new URL(trimmed);
      host = (url.protocol === "ssh:" ? url.hostname : url.host).toLowerCase();
    } catch {
      return null;
    }
  }
  if (host.length === 0) return null;
  let hostname: string;
  try {
    hostname = new URL(`https://${host}`).hostname.toLowerCase();
  } catch {
    hostname = host.replace(/:\d+$/u, "").toLowerCase();
  }
  return { remoteUrl: trimmed, host, hostname };
}

export function unknownRemoteProvider(remote: GitRemoteHost): SourceControlProviderInfo {
  return {
    kind: SourceControlProviderKind.make("unknown"),
    name: remote.host,
    baseUrl: `https://${remote.host}`,
  };
}

export function recognizeRemoteWith(
  definition: Pick<SourceControlDefinition, "recognizeRemote">,
  remoteUrl: string,
): SourceControlProviderInfo | null {
  const remote = parseGitRemoteHost(remoteUrl);
  return remote === null ? null : definition.recognizeRemote(remote);
}

function defaultRepositorySelector(
  identity: RepositorySelectorIdentity | null | undefined,
): string | null {
  if (!identity) return null;
  if (identity.displayName) return identity.displayName;
  return identity.owner && identity.name ? `${identity.owner}/${identity.name}` : null;
}

export const UNKNOWN_SOURCE_CONTROL_CLIENT: SourceControlDefinition = {
  kind: SourceControlProviderKind.make("unknown"),
  label: "source control",
  pickerLabel: "source control",
  icon: null,
  changeRequest: {
    shortLabel: "change request",
    shortLabelWithArticle: "a change request",
    singular: "change request",
    plural: "change requests",
  },
  repositoryPathHint: "URL",
  publicHost: null,
  publishDescription: "Your signed-in server",
  publishHost: (signedInHost) => signedInHost ?? "your server",
  newRepositoryOwner: () => null,
  defaultCloneTransport: "ssh",
  changeRequestUrl: () => null,
  parseChangeRequestUrl: () => null,
  changeRequestUrlFromReferenceAutolink: () => null,
  changeRequestActions: new Set(),
  checkoutCommand: () => null,
  authorProfileUrl: () => null,
  reviewSummaryRequired: () => false,
  checkoutCommandArgument: () => null,
  isChangeRequestReference: () => false,
  checkoutChangeRequestHost: () => null,
  recognizeRemote: () => null,
  isChangeRequestInRepository: (identity, link) =>
    isChangeRequestInProjectRepository(
      projectChangeRequestHost(identity, "unknown"),
      identity,
      link,
    ),
  canReadChangeRequestOnHost: (identity, link) =>
    isChangeRequestOnProjectHost(projectChangeRequestHost(identity, "unknown"), identity, link),
};

export interface ParsedChangeRequest {
  readonly definition: SourceControlDefinition;
  readonly link: ParsedChangeRequestUrl;
}

export interface ParsedCommit {
  readonly definition: SourceControlDefinition;
  readonly link: CommitLink;
}

export interface SourceControlMedia extends SourceControlMediaUrl {
  readonly definition: SourceControlDefinition;
}

export interface SourceControlDefinitionRegistry {
  readonly definitions: ReadonlyArray<SourceControlDefinition>;
  readonly get: (kind: string | null | undefined) => SourceControlDefinition;
  readonly find: (kind: string) => SourceControlDefinition | undefined;
  readonly findByPublicHost: (hostname: string) => SourceControlDefinition | undefined;
  readonly findByPublicDomain: (hostname: string) => SourceControlDefinition | undefined;
  readonly parseChangeRequestUrl: (url: string) => ParsedChangeRequest | null;
  readonly parseIssueUrl: (
    url: string,
    kind?: SourceControlProviderKind,
  ) => { readonly definition: SourceControlDefinition; readonly link: IssueLink } | null;
  readonly parseCommitUrl: (url: string, kind?: SourceControlProviderKind) => ParsedCommit | null;
  readonly findByChangeRequestUrl: (url: string) => SourceControlDefinition | undefined;
  readonly hostLabelForChangeRequestUrl: (url: string) => string;
  readonly isSameChangeRequest: (left: string, right: string) => boolean;
  readonly changeRequestUrlFromReferenceAutolink: (url: string) => string | null;
  readonly repositoryUrlFromPage: (url: string) => string | null;
  readonly recognizeRemote: (remoteUrl: string) => SourceControlProviderInfo | null;
  readonly repositoryKeyFromRemote: (remoteUrl: string) => string;
  readonly canonicalRepositoryKey: (key: string) => string;
  readonly findByRepositoryKey: (key: string) => SourceControlDefinition | undefined;
  readonly repositorySelector: (
    identity: RepositorySelectorIdentity | null | undefined,
  ) => string | null;
  readonly issueScope: (identity: IssueScopeIdentity | null | undefined) => string | null;
  readonly issueBindings: (
    identity: RepositoryIdentity | null | undefined,
  ) => ReadonlyArray<IssueBinding>;
  readonly changeRequestHost: <const Kind extends string | undefined>(
    identity: ChangeRequestHostIdentity,
    kind: Kind,
  ) => string | Kind;
  readonly mediaUrl: (url: string) => SourceControlMedia | null;
}

function httpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function inOrder(
  definitions: ReadonlyArray<SourceControlDefinition>,
  firstKinds: ReadonlyArray<SourceControlProviderKind> | undefined,
): ReadonlyArray<SourceControlDefinition> {
  const first = (firstKinds ?? []).flatMap(
    (kind) => definitions.find((definition) => definition.kind === kind) ?? [],
  );
  return [...first, ...definitions.filter((definition) => !first.includes(definition))];
}

export function makeSourceControlDefinitionRegistry(
  definitions: ReadonlyArray<SourceControlDefinition>,
  options?: {
    readonly claimChangeRequestUrlsFirst?: ReadonlyArray<SourceControlProviderKind>;
    readonly recognizeRemotesIn?: ReadonlyArray<SourceControlProviderKind>;
  },
): SourceControlDefinitionRegistry {
  const byKind = new Map<string, SourceControlDefinition>();
  for (const definition of definitions) {
    if (byKind.has(definition.kind)) {
      throw new Error(`Source control host '${definition.kind}' is defined more than once.`);
    }
    byKind.set(definition.kind, definition);
  }
  const claimOrder = inOrder(definitions, options?.claimChangeRequestUrlsFirst);
  const recognitionOrder = inOrder(definitions, options?.recognizeRemotesIn);
  const canonicalKeyPath = (key: string) => {
    const slash = key.indexOf("/");
    return slash < 0
      ? key
      : `${key.slice(0, slash)}/${canonicalRepositoryPath(key.slice(slash + 1))}`;
  };
  const repositoryKeyOwner = (written: string) => {
    const key = canonicalKeyPath(written);
    for (const definition of definitions) {
      const canonical = definition.canonicalRepositoryKey?.(key);
      if (canonical != null) return { definition, canonical };
    }
    return undefined;
  };
  const remoteOwner = (remote: GitRemoteHost) =>
    recognitionOrder.find((definition) => definition.recognizeRemote(remote) !== null);
  const repositorySelector = (identity: RepositorySelectorIdentity | null | undefined) =>
    identity?.provider === undefined
      ? defaultRepositorySelector(identity)
      : (byKind.get(identity.provider)?.repositorySelector ?? defaultRepositorySelector)(identity);
  const parseChangeRequestUrl = (value: string): ParsedChangeRequest | null => {
    const url = httpUrl(value);
    if (url === null) return null;
    for (const definition of claimOrder) {
      const link = definition.parseChangeRequestUrl(url);
      if (link !== null) return { definition, link };
    }
    return null;
  };
  const issueScope = (identity: IssueScopeIdentity | null | undefined) => {
    const scopeOf =
      identity?.provider === undefined ? undefined : byKind.get(identity.provider)?.issueScope;
    return scopeOf === undefined || identity == null
      ? repositorySelector(identity)
      : scopeOf(identity);
  };
  const changeRequestHost = <const Kind extends string | undefined>(
    identity: ChangeRequestHostIdentity,
    kind: Kind,
  ): string | Kind =>
    (kind === undefined ? undefined : byKind.get(kind)?.changeRequestHost?.(identity)) ??
    projectChangeRequestHost(identity, kind);
  const issueBindings = (identity: RepositoryIdentity | null | undefined) => {
    const tracker = identity?.provider;
    if (!identity || tracker === undefined || tracker === "unknown") return [];
    const scope = issueScope(identity);
    if (scope === null) return [];
    const host = changeRequestHost(identity, tracker);
    const primary = { tracker, host, scope };
    const origin = identity.origin;
    const originUrl = origin?.remoteUrl === undefined ? null : httpUrl(origin.remoteUrl);
    const primaryUrl =
      (identity.locator?.remoteUrl === undefined ? null : httpUrl(identity.locator.remoteUrl)) ??
      (identity.webUrl === undefined ? null : httpUrl(identity.webUrl));
    if (
      origin === undefined ||
      projectChangeRequestHost(origin, undefined) !==
        projectChangeRequestHost(identity, undefined) ||
      (originUrl !== null &&
        (primaryUrl === null ? originUrl.host !== host : originUrl.origin !== primaryUrl.origin))
    )
      return [primary];
    const originScope = issueScope({
      provider: tracker,
      canonicalKey: origin.canonicalKey,
      displayName: origin.displayName ?? origin.canonicalKey.split("/").slice(1).join("/"),
    });
    if (originScope === null || originScope.toLowerCase() === scope.toLowerCase()) return [primary];
    return [primary, { tracker, host, scope: originScope }];
  };
  return {
    definitions,
    get: (kind) =>
      (kind == null ? definitions[0] : byKind.get(kind)) ?? UNKNOWN_SOURCE_CONTROL_CLIENT,
    find: (kind) => byKind.get(kind),
    findByPublicHost: (hostname) => {
      const host = hostname.toLowerCase();
      return definitions.find((definition) => definition.publicHost === host);
    },
    findByPublicDomain: (hostname) => {
      const host = hostname.toLowerCase();
      return definitions.find(
        (definition) =>
          definition.publicHost !== null &&
          (host === definition.publicHost || host.endsWith(`.${definition.publicHost}`)),
      );
    },
    parseChangeRequestUrl,
    parseIssueUrl: (value, kind) => {
      const url = httpUrl(value);
      if (url === null) return null;
      const preferred = kind === undefined ? undefined : byKind.get(kind);
      for (const definition of kind === undefined ? claimOrder : preferred ? [preferred] : []) {
        const link = definition.parseIssueUrl?.(url, preferred !== undefined) ?? null;
        if (link !== null) return { definition, link };
      }
      return null;
    },
    parseCommitUrl: (value, kind) => {
      const url = httpUrl(value);
      if (url === null) return null;
      const preferred = kind === undefined ? undefined : byKind.get(kind);
      for (const definition of kind === undefined ? claimOrder : preferred ? [preferred] : []) {
        const link = definition.parseCommitUrl?.(url, preferred !== undefined);
        if (link != null) return { definition, link };
      }
      return null;
    },
    findByChangeRequestUrl: (url) => parseChangeRequestUrl(url)?.definition,
    hostLabelForChangeRequestUrl: (url) =>
      parseChangeRequestUrl(url)?.definition.label ?? "the host",
    isSameChangeRequest: (left, right) => {
      const a = parseChangeRequestUrl(left)?.link;
      const b = parseChangeRequestUrl(right)?.link;
      return (
        a !== undefined &&
        b !== undefined &&
        a.host === b.host &&
        a.repository === b.repository &&
        a.number === b.number &&
        a.authority === b.authority
      );
    },
    changeRequestUrlFromReferenceAutolink: (value) => {
      const url = httpUrl(value);
      if (url === null) return null;
      for (const definition of claimOrder) {
        const candidate = definition.changeRequestUrlFromReferenceAutolink(url);
        if (candidate !== null) return candidate;
      }
      return null;
    },
    repositoryUrlFromPage: (value) => {
      const url = httpUrl(value);
      if (url === null) return null;
      const remote = parseGitRemoteHost(value);
      const owner = remote === null ? undefined : remoteOwner(remote);
      if (owner) return owner.repositoryUrlFromPage?.(url, true) ?? null;
      if (url.pathname.replace(/\/$/u, "").endsWith(".git")) return null;
      const [repositoryUrl, ...others] = new Set(
        claimOrder.flatMap((definition) => definition.repositoryUrlFromPage?.(url, false) ?? []),
      );
      return repositoryUrl !== undefined && repositoryUrl !== url.href && others.length === 0
        ? repositoryUrl
        : null;
    },
    recognizeRemote: (remoteUrl) => {
      const remote = parseGitRemoteHost(remoteUrl);
      if (remote === null) return null;
      for (const definition of recognitionOrder) {
        const provider = definition.recognizeRemote(remote);
        if (provider !== null) return provider;
      }
      return unknownRemoteProvider(remote);
    },
    repositoryKeyFromRemote: (remoteUrl) => {
      const key = normalizeGitRemoteUrl(remoteUrl);
      const written = parseGitRemoteRepository(remoteUrl, { keepGitSuffix: true });
      if (written === null) return key;
      for (const definition of definitions) {
        const spelled = definition.repositoryKeyFromRemote?.(`${written.host}/${written.path}`);
        if (spelled != null) return spelled;
      }
      return key;
    },
    canonicalRepositoryKey: (key) => repositoryKeyOwner(key)?.canonical ?? canonicalKeyPath(key),
    findByRepositoryKey: (key) => repositoryKeyOwner(key)?.definition,
    repositorySelector,
    issueScope,
    issueBindings,
    changeRequestHost,
    mediaUrl: (value) => {
      const url = httpUrl(value);
      if (url === null) return null;
      for (const definition of definitions) {
        const media = definition.mediaUrl?.(url);
        if (media != null) return { ...media, definition };
      }
      return null;
    },
  };
}

export function readSourceControlHostSettings<S extends SourceControlHostSettingsSchema>(
  schema: S,
  saved: unknown,
): S["Type"] {
  const decode = Schema.decodeUnknownOption(schema as Schema.Decoder<S["Type"]>);
  const decoded = decode(saved ?? {});
  if (decoded._tag === "Some") return decoded.value;
  const fallback = decode({});
  if (fallback._tag === "Some") return fallback.value;
  throw new Error("A source control host settings schema must decode an empty object.");
}
