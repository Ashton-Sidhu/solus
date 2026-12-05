// @effect-diagnostics nodeBuiltinImport:off -- The interpreter sits beside the launcher it belongs to.
import * as Context from "effect/Context";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export type AzureCliInstaller = "MSI" | "ZIP";

export interface AzureCliInstall {
  readonly interpreter: string;
  readonly installer: AzureCliInstaller;
}

const INSTALLERS_BY_LAUNCHER_DIRECTORY: Readonly<Record<string, AzureCliInstaller>> = {
  wbin: "MSI",
  bin: "ZIP",
};

export const azureCliInstall = (
  launcherPath: string,
  pathExists: (filePath: string) => boolean = NodeFS.existsSync,
): AzureCliInstall | undefined => {
  const path = NodePath.win32;
  const extension = path.extname(launcherPath).toLowerCase();
  if (extension !== ".cmd" && extension !== ".bat") return undefined;
  const launcherDirectory = path.dirname(launcherPath);
  const installer =
    INSTALLERS_BY_LAUNCHER_DIRECTORY[path.basename(launcherDirectory).toLowerCase()];
  if (installer === undefined) return undefined;
  const install = path.dirname(launcherDirectory);
  const cliPackage = path.join(install, "Lib", "site-packages", "azure", "cli");
  if (!pathExists(cliPackage)) return undefined;
  const interpreter = path.join(install, "python.exe");
  return pathExists(interpreter) ? { interpreter, installer } : undefined;
};

export const AzureCliInstallLocation = Context.Reference<
  (launcherPath: string) => AzureCliInstall | undefined
>("@t3tools/source-control-azure-devops/azureCliInstallLocation", {
  defaultValue: () => azureCliInstall,
});
