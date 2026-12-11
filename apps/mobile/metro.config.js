const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { getDefaultConfig } = require("expo/metro-config");
const { withUniwindConfig } = require("uniwind/metro");
const extraThemes = require("./generated-uniwind-theme-names.json");



process.env.EXPO_NO_METRO_LAZY ??= "1";

/** @type {import("expo/metro-config").MetroConfig} */
const config = getDefaultConfig(__dirname);
const workspaceRoot = __dirname;
const solusRoot = path.resolve(workspaceRoot, "../..");
const solusMobile = path.join(__dirname, "solus-core");
config.watchFolders = [
  ...(config.watchFolders ?? []),
  solusMobile,
  path.join(solusRoot, "packages"),
  path.join(solusRoot, "node_modules"),
  path.dirname(solusMobile),
];
const resolveUpstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const resolve = resolveUpstream ?? context.resolveRequest;
  if (name.startsWith("@solus-mobile/"))
    return resolve(context, path.join(solusMobile, name.slice("@solus-mobile/".length)), platform);
  if (context.originModulePath.startsWith(solusMobile + path.sep) && name.startsWith(".")) {
    const source = path.relative(
      solusMobile,
      path.resolve(path.dirname(context.originModulePath), name),
    );
    const shared = {
      "components/AppText": "components/ui/AppText",
      "components/AppSymbol": "components/ui/AppSymbol",
      "lib/useUniwindTheme": "lib/useUniwindTheme",
      "features/settings/appearance/AppearancePreferencesProvider":
        "features/settings/appearance/AppearancePreferencesProvider",
    }[source];
    if (shared) return resolve(context, path.join(__dirname, "src", shared), platform);
  }
  if (
    context.originModulePath.startsWith(solusRoot + path.sep) &&
    !context.originModulePath.startsWith(workspaceRoot + path.sep) &&
    (name === "react" ||
      name.startsWith("react/") ||
      name === "react-native" ||
      name.startsWith("react-native-") ||
      name.startsWith("@react-navigation/") ||
      name === "uniwind" ||
      name === "expo" ||
      name.startsWith("expo-"))
  ) {
    return resolve(
      { ...context, originModulePath: path.join(__dirname, "index.ts") },
      name,
      platform,
    );
  }
  return resolve(context, name, platform);
};
const generatedLicenseModuleRoot = path.join(__dirname, ".generated", "third-party-licenses");
const licenseGeneratorSource = path.join(
  workspaceRoot,
  "scripts",
  "lib",
  "third-party-licenses.ts",
);

config.watchFolders = [...new Set([...(config.watchFolders ?? []), workspaceRoot])];
config.resolver = {
  ...config.resolver,
  extraNodeModules: {
    ...config.resolver?.extraNodeModules,
    "@t3tools/mobile-third-party-licenses": generatedLicenseModuleRoot,
  },
};

async function writeFileIfChanged(filePath, contents) {
  try {
    if ((await fs.promises.readFile(filePath, "utf8")) === contents) return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await fs.promises.writeFile(filePath, contents, "utf8");
}

async function generateMobileThirdPartyLicenses() {
  await fs.promises.mkdir(generatedLicenseModuleRoot, { recursive: true });
  const generatorVersion = (await fs.promises.stat(licenseGeneratorSource)).mtimeMs;
  const { generateThirdPartyLicenseManifest } = await import(
    `${pathToFileURL(licenseGeneratorSource).href}?version=${String(generatorVersion)}`
  );
  const manifest = await generateThirdPartyLicenseManifest({
    configFile: path.join(workspaceRoot, "third-party-licenses.config.json"),
    packageManifests: [{ bundle: "mobile", path: path.join(__dirname, "package.json") }],
  });

  await Promise.all([
    writeFileIfChanged(
      path.join(generatedLicenseModuleRoot, "index.js"),
      `module.exports = ${JSON.stringify(manifest)};\n`,
    ),
    writeFileIfChanged(
      path.join(generatedLicenseModuleRoot, "package.json"),
      '{"main":"index.js"}\n',
    ),
  ]);
}

const upstreamTransformOptions = config.transformer?.getTransformOptions;
config.transformer = {
  ...config.transformer,
  getTransformOptions: async (entryPoints, options, getDependenciesOf) => {
    const base = upstreamTransformOptions
      ? await upstreamTransformOptions(entryPoints, options, getDependenciesOf)
      : {};
    return {
      ...base,
      transform: {
        experimentalImportSupport: false,
        ...base?.transform,
        inlineRequires: true,
      },
    };
  },
};

module.exports = generateMobileThirdPartyLicenses().then(() =>
  withUniwindConfig(config, {
    cssEntryFile: "./global.css",
    extraThemes,
    polyfills: { rem: 14 },
  }),
);
