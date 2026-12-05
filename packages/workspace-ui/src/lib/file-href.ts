export interface FileHrefTarget {
  path: string;
  line?: number;
}

const LINE_SUFFIX_RE = /^(.+?):(\d+)(?::\d+)?$/;

export function splitFileLine(path: string): FileHrefTarget {
  const match = path.match(LINE_SUFFIX_RE);
  return match ? { path: match[1], line: Number(match[2]) } : { path };
}
