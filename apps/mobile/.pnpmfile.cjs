const fs = require("node:fs");
const path = require("node:path");


function forkTarballPatches(patchedDependencies) {
  const manifestPath = path.join(__dirname, "package.json");
  if (!patchedDependencies || !fs.existsSync(manifestPath)) return [];
  const { dependencies = {} } = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const forks = Object.keys(dependencies).filter((name) =>
    String(dependencies[name]).startsWith("file:deps/"),
  );
  return Object.keys(patchedDependencies).filter((key) =>
    forks.some((name) => key === name || key.startsWith(`${name}@`)),
  );
}

module.exports = {
  hooks: {
    updateConfig(config) {
      const forkPatches = forkTarballPatches(config.patchedDependencies);
      if (forkPatches.length > 0) {
        throw new Error(
          `pnpm-workspace.yaml patches ${forkPatches.join(", ")}, which ships as a fork tarball in ` +
            "deps. Change the fork and replace the tarball instead (deps/README.md).",
        );
      }
      // oxlint-disable-next-line t3code/no-global-process-runtime -- pnpm loads this file before any Effect runtime exists.
      if (process.platform !== "win32") return config;
      return {
        ...config,
        supportedArchitectures: {
          os: ["current", "linux"],
          cpu: ["current", "x64"],
          libc: ["current", "glibc"],
        },
      };
    },
  },
};
