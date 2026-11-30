/*
 * A code span that names a file renders as a chip. The chip has room for the
 * last two segments only, so the parts it drops are rendered copy-only: a
 * selection copied out of a message then carries the whole path the author
 * wrote, not the two segments that happened to fit.
 */

import { hostPathBaseName, hostPathSegments, hostPathSeparator } from "@solus/contracts/host-path";
import { boldTextInCodeSpan } from "@solus/document-model/markdown";

/** A bare abbreviated-or-full hex hash — an address rather than a literal you
 *  would retype. A surface may style it through `.markdown-sha`. */
export const COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i;

/** Whether `CodeSpan` draws this code span as a bare `<code>`, the markup
 *  marked writes for it: it names no file, bolds nothing, and is no hash. */
export function isBareCodeSpan(codeText: string): boolean {
  return (
    !COMMIT_HASH_RE.test(codeText) &&
    boldTextInCodeSpan(codeText) === null &&
    codeSpanFileTarget(codeText) === null &&
    codeSpanWebUrl(codeText) === null
  );
}

/** The address a code span holds when it is one whole http(s) URL. `CodeSpan`
 *  draws it as a link, so a click opens it and the right-click menu offers to
 *  open it in the default browser. */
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

/** The one directory the chip shows, with its slash. Empty for a bare name. */
export function parentDir(path: string): string {
  const parts = hostPathSegments(path);
  if (parts.length < 2) return "";
  return `${parts[parts.length - 2]}${hostPathSeparator(path)}`;
}

/** Everything ahead of what the chip shows. Empty when the chip shows it all. */
export function leadingDirs(path: string): string {
  return path.slice(0, path.length - (parentDir(path) + hostPathBaseName(path)).length);
}

/*
 * Which code spans name a file. Adapted from T3 Code's
 * `inlineCodeFilePathCandidate` (packages/client-runtime/src/markdownLinks.ts,
 * MIT). The mobile app does not run this rule: like T3's phone app, it
 * recognizes code spans with Enriched Markdown's inline-code pattern
 * (apps/mobile/src/lib/enrichedLinkPresentation.ts).
 *
 * A code span mostly holds identifiers, commands, and refs (`node.meta`,
 * `origin/main`, `port:3000`, `/api/sessions`), so it becomes a chip only on
 * strong evidence: a path prefix, a file extension, a known file name, or a
 * `:line` suffix. The checks are T3's inline-code candidate rule followed by
 * the file test its link resolver applies to that candidate. Two deliberate
 * differences from mobile: a known extensionless name in a folder
 * (`docker/Dockerfile`) is a file, and a folder may hold any character
 * (`app/[id]/page.tsx`).
 */

const RELATIVE_PATH_PREFIX_RE = /^(~\/|\.{1,2}\/)/;
const WINDOWS_ABSOLUTE_PATH_RE = /^(?:\\\\|[a-zA-Z]:(?:[/\\]|$))/;
const POSITION_SUFFIX_RE = /:(\d+)(?::\d+)?$/;
// Whitespace, a backtick, or a URL scheme. `https://host/a.ts` is an address,
// and its first segment is the scheme, so the hostname check never sees the
// host. A scheme has two letters or more, so a drive (`C://x`) is not one.
const DISQUALIFIER_RE = /[\s`]|^[a-z][a-z0-9+.-]+:\/\//i;
const PATH_SEPARATOR_RE = /[\\/]/;
// Agents shorten long paths with a `...` or `…` segment. No file has that name.
const ELIDED_PATH_SEGMENT_RE = /(?:^|[\\/])(?:\.{3,}|…)(?:[\\/]|$)/;
const FILE_EXTENSION_RE = /\.[A-Za-z0-9_-]+$/;
// A final dot between digits marks a version or model id (`glm-5.3`,
// `Qwen2.5-Coder`), not an extension. `ls.1` and `libfoo.so.1` stay files.
const VERSION_SUFFIX_RE = /\d\.\d[^.]*$/;
const NUMERIC_DOTTED_RE = /^\d+(?:\.\d+)+$/;
// Standard OS and dev-container roots; app routes such as /api/ or /chat/ are
// left out so a route in prose never reads as a file.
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
// Allowlists, so a dotted folder (`conf.d/`) or file (`Makefile.in:12`) is not
// read as a host.
const GENERIC_HOSTNAME_TLDS = new Set([
  "com", "net", "org", "io", "dev", "app", "ai", "co", "edu", "gov", "mil",
  "info", "biz", "xyz", "me", "tv", "gg", "chat", "cloud", "site",
  "online", "tech", "store", "link",
]);
// Country codes also name file extensions; a `:line` suffix makes a `.pl`,
// `.pt`, or C++ `.cc` file more likely than a host.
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

/** The file (and line) a code span names, or null when it is not a path. */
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
    // An explicit path prefix is evidence enough.
  } else if (candidate.startsWith("/")) {
    const isFilesystemRoot = POSIX_FILE_ROOT_PREFIXES.some((prefix) => path.startsWith(prefix));
    if (!isFilesystemRoot && !position && !namesFile) return null;
  } else {
    if (looksLikeHostname(path.split("/")[0] ?? path, !!position)) return null;
    if (VERSION_SUFFIX_RE.test(name)) return null;
    // A folder with a `:line` may name an extensionless file; a bare name may not.
    if (!namesFile && !(position && path.includes("/"))) return null;
  }
  return position ? { path, line: Number(position[1]) } : { path };
}
