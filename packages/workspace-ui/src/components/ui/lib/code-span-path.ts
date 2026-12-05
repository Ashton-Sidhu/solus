
import { hostPathBaseName, hostPathSegments, hostPathSeparator } from "@solus/contracts/host-path";
import { boldTextInCodeSpan } from "@solus/document-model/markdown";

export const COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i;

export function isBareCodeSpan(codeText: string): boolean {
  return (
    !COMMIT_HASH_RE.test(codeText) &&
    boldTextInCodeSpan(codeText) === null &&
    codeSpanFileTarget(codeText) === null &&
    codeSpanWebUrl(codeText) === null
  );
}

export function codeSpanWebUrl(codeText: string): string | null {
  const trimmed = codeText.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  try {
    new URL(trimmed);
    return trimmed;
  } catch {
    return null;
  }
}

export function parentDir(path: string): string {
  const parts = hostPathSegments(path);
  if (parts.length < 2) return "";
  return `${parts[parts.length - 2]}${hostPathSeparator(path)}`;
}

export function leadingDirs(path: string): string {
  return path.slice(0, path.length - (parentDir(path) + hostPathBaseName(path)).length);
}


const RELATIVE_PATH_PREFIX_RE = /^(~\/|\.{1,2}\/)/;
const WINDOWS_ABSOLUTE_PATH_RE = /^(?:\\\\|[a-zA-Z]:(?:[/\\]|$))/;
const POSITION_SUFFIX_RE = /:(\d+)(?::\d+)?$/;

const DISQUALIFIER_RE = /[\s`]|^[a-z][a-z0-9+.-]+:\/\//i;
const PATH_SEPARATOR_RE = /[\\/]/;
const ELIDED_PATH_SEGMENT_RE = /(?:^|[\\/])(?:\.{3,}|…)(?:[\\/]|$)/;
const FILE_EXTENSION_RE = /\.[A-Za-z0-9_-]+$/;

const VERSION_SUFFIX_RE = /\d\.\d[^.]*$/;
const NUMERIC_DOTTED_RE = /^\d+(?:\.\d+)+$/;

const POSIX_FILE_ROOT_PREFIXES = [
  "/Users/", "/home/", "/tmp/", "/var/", "/etc/", "/opt/", "/mnt/", "/Volumes/",
  "/private/", "/root/", "/usr/", "/bin/", "/sbin/", "/lib/", "/lib64/", "/srv/",
  "/dev/", "/proc/", "/sys/", "/run/", "/boot/", "/media/", "/workspace/",
  "/workspaces/",
];
const EXTENSIONLESS_FILE_NAMES = new Set([
  "Makefile", "makefile", "GNUmakefile", "Dockerfile", "Containerfile",
  "Justfile", "justfile", "Rakefile", "Gemfile", "Procfile", "Brewfile",
  "Caddyfile", "Vagrantfile", "Jenkinsfile", "Podfile", "Fastfile", "BUILD",
  "WORKSPACE", "LICENSE", "LICENCE", "COPYING", "NOTICE", "AUTHORS",
  "CONTRIBUTORS", "CHANGELOG", "README", "CODEOWNERS",
]);

const GENERIC_HOSTNAME_TLDS = new Set([
  "com", "net", "org", "io", "dev", "app", "ai", "co", "edu", "gov", "mil",
  "info", "biz", "xyz", "me", "tv", "gg", "chat", "cloud", "site",
  "online", "tech", "store", "link",
]);

const COUNTRY_HOSTNAME_TLDS = new Set([
  "uk", "de", "fr", "nl", "se", "no", "fi", "dk", "pl", "ch", "at", "be", "es",
  "it", "pt", "eu", "us", "ca", "au", "nz", "jp", "kr", "cn", "br", "ru", "mx",
  "ie", "cz", "tr", "sg", "hk", "cc",
]);

function looksLikeHostname(segment: string, hasPosition: boolean): boolean {
  if (segment.startsWith(".")) return false;
  const lowered = segment.toLowerCase();
  if (lowered === "localhost" || NUMERIC_DOTTED_RE.test(segment)) return true;
  const labels = lowered.split(".");
  const lastLabel = labels.at(-1);
  if (labels.length < 2 || lastLabel === undefined) return false;
  if (GENERIC_HOSTNAME_TLDS.has(lastLabel)) return true;
  return !hasPosition && COUNTRY_HOSTNAME_TLDS.has(lastLabel);
}

export interface CodeSpanFileTarget {
  path: string;
  line?: number;
}

export function codeSpanFileTarget(codeText: string): CodeSpanFileTarget | null {
  const trimmed = codeText.trim();
  if (trimmed.length === 0 || DISQUALIFIER_RE.test(trimmed)) return null;

  const isWindowsAbsolute = WINDOWS_ABSOLUTE_PATH_RE.test(trimmed);
  const candidate = isWindowsAbsolute ? trimmed : trimmed.replaceAll("\\", "/");
  const position = candidate.match(POSITION_SUFFIX_RE);
  if (!position && !PATH_SEPARATOR_RE.test(candidate)) return null;

  const path = position ? candidate.slice(0, position.index) : candidate;
  if (ELIDED_PATH_SEGMENT_RE.test(path)) return null;
  const name = hostPathBaseName(path);
  const namesFile = FILE_EXTENSION_RE.test(name) || EXTENSIONLESS_FILE_NAMES.has(name);

  if (isWindowsAbsolute || RELATIVE_PATH_PREFIX_RE.test(candidate)) {
  } else if (candidate.startsWith("/")) {
    const isFilesystemRoot = POSIX_FILE_ROOT_PREFIXES.some((prefix) => path.startsWith(prefix));
    if (!isFilesystemRoot && !position && !namesFile) return null;
  } else {
    if (looksLikeHostname(path.split("/")[0] ?? path, !!position)) return null;
    if (VERSION_SUFFIX_RE.test(name)) return null;
    if (!namesFile && !(position && path.includes("/"))) return null;
  }
  return position ? { path, line: Number(position[1]) } : { path };
}
