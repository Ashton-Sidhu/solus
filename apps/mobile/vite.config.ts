import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
import { defineConfig, normalizePath } from "vite-plus";
import "vite-plus/test/config";

const reactTests = [
  "**/*.test.tsx",
];

const sourceRoot = `${normalizePath(NodeURL.fileURLToPath(new URL("./src", import.meta.url)))}/`;
const require = NodeModule.createRequire(import.meta.url);
const babel: {
  transformAsync: (
    code: string,
    options: Record<string, unknown>,
  ) => Promise<{ code?: string | null; map?: object | null } | null>;
} = require("@babel/core");
const babelConfig = require("./babel.config.js")({ cache: () => {} });
const testPlatform = process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios";

const gtTestModule = "\0gt-react-native";
const gtReactNativeEntry = require.resolve("gt-react-native");
const gtTestConfig = JSON.stringify({ defaultLocale: require("./gt.config.json").defaultLocale });
const gtTestModuleCode = `
import { I18nStore, ReactI18nCache, initializeI18nConfig, setI18nStore, setReactI18nCache } from "@generaltranslation/react-core/pure";
import { ReadonlyConditionStore, createConditionStoreSingleton } from "gt-i18n/internal";
const config = ${gtTestConfig};
initializeI18nConfig(config, "SPA");
setReactI18nCache(new ReactI18nCache(config));
createConditionStoreSingleton().setConditionStore(new ReadonlyConditionStore({ locale: config.defaultLocale }));
setI18nStore(new I18nStore());
export * from "@generaltranslation/react-core/components";
export * from "@generaltranslation/react-core/hooks";
export * from "@generaltranslation/react-core/pure";
export const initializeGT = () => {};
export const GTProvider = (props) => props.children;
`;

export default defineConfig({
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@solus-mobile": NodeURL.fileURLToPath(
        new URL("./solus-core", import.meta.url),
      ),
    },
  },
  plugins: [
    {
      name: "gt-react-native-test",
      enforce: "pre",
      resolveId(source, importer) {
        if (source === "gt-react-native") return gtTestModule;
        if (importer === gtTestModule) {
          return this.resolve(source, gtReactNativeEntry, { skipSelf: true });
        }
      },
      load(id) {
        if (id === gtTestModule) return gtTestModuleCode;
      },
    },
  ],
  server: { fs: { deny: [".env", ".env.*", "*.{crt,pem}"] } },
  test: {
    hookTimeout: 60_000,
    testTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["**/*.test.{ts,tsx,mjs}"],
          exclude: ["**/node_modules/**", "packages/**", ...reactTests],
          setupFiles: [
            "./packages/shared/src/testing/longTempDir.ts",
            "./packages/shared/src/testing/providerEnv.ts",
            "./packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
      {
        extends: true,
        plugins: [
          {
            name: `mobile-release-react-compiler-${testPlatform}`,
            enforce: "pre",
            async transform(code, id) {
              if (
                !normalizePath(id).startsWith(sourceRoot) ||
                !/\.tsx?$/.test(id) ||
                /\.test\.tsx?$/.test(id)
              ) {
                return;
              }
              const result = await babel.transformAsync(code, {
                ...babelConfig,
                presets: babelConfig.presets.map(([name, options]: [string, object]) => [
                  require.resolve(name),
                  { ...options, enableBabelRuntime: false },
                ]),
                filename: id,
                babelrc: false,
                configFile: false,
                sourceMaps: true,
                caller: {
                  name: "metro",
                  bundler: "metro",
                  platform: testPlatform,
                  isDev: false,
                  isServer: false,
                  isNodeModule: false,
                  supportsStaticESM: true,
                  supportsReactCompiler: true,
                },
              });
              if (result?.code) return { code: result.code, map: result.map };
            },
          },
        ],
        test: {
          name: "react",
          include: reactTests,
          environment: "jsdom",
          setupFiles: [
            "./packages/shared/src/testing/providerEnv.ts",
            "./packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
    ],
  },
});
