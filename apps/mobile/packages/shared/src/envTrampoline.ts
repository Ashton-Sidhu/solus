// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

const ENV = "/usr/bin/env";

let chdirSupport: Promise<boolean> | undefined;

export const supportsEnvChdir = (): Promise<boolean> =>
  (chdirSupport ??= new Promise((resolve) =>
    NodeChildProcess.execFile(ENV, ["-C", "/", "--", "/bin/sh", "-c", ":"], (error) =>
      resolve(error === null),
    ),
  ));

export function envTrampoline<Arg>(
  command: string,
  args: ReadonlyArray<Arg>,
  cwd: string | undefined,
): { readonly command: string; readonly args: Array<Arg | string> } | undefined {
  if (command === "" || command === "-" || command.includes("=")) return undefined;
  return {
    command: ENV,
    args: [...(cwd === undefined ? [] : ["-C", cwd]), "--", command, ...args],
  };
}
