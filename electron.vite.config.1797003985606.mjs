// electron.vite.config.ts
import { cpSync } from "fs";
import { dirname as dirname2, resolve } from "path";
import { createRequire as createRequire2 } from "module";
import { defineConfig, loadEnv } from "electron-vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";

// scripts/vite-icon-collections.ts
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// packages/workspace-ui/src/components/settings/lib/app-logos.ts
var APP_LOGOS = /* @__PURE__ */ new Map([
  ["vscode", "logos:visual-studio-code"],
  ["cursor", "simple-icons:cursor"],
  ["zed", "simple-icons:zedindustries"],
  ["sublime", "logos:sublimetext-icon"],
  ["intellij", "logos:intellij-idea"],
  ["pycharm", "logos:pycharm"],
  ["webstorm", "logos:webstorm"],
  ["goland", "logos:goland"],
  ["datagrip", "logos:datagrip"],
  ["dataspell", "logos:dataspell"],
  ["phpstorm", "logos:phpstorm"],
  ["rubymine", "logos:rubymine"],
  ["vim", "logos:vim"],
  ["nvim", "simple-icons:neovim"],
  ["helix", "simple-icons:helix"],
  ["emacs", "logos:emacs"],
  ["ghostty", "simple-icons:ghostty"],
  ["iterm2", "simple-icons:iterm2"],
  ["wezterm", "simple-icons:wezterm"],
  ["alacritty", "simple-icons:alacritty"]
]);
var LOGOS_BY_APP_NAME = /* @__PURE__ */ new Map([
  ["Warp", "simple-icons:warp"],
  ["Hyper", "logos:hyper"]
]);
var APP_LOGO_NAMES = [...APP_LOGOS.values(), ...LOGOS_BY_APP_NAME.values()];

// packages/workspace-ui/src/components/settings/lib/provider-logos.ts
var PROVIDER_LOGOS = {
  github: "simple-icons:github",
  atlassian: "logos:atlassian",
  linear: "simple-icons:linear"
};
var PROVIDER_LOGO_NAMES = Object.values(PROVIDER_LOGOS);

// packages/workspace-ui/src/components/webhooks/lib/webhook-sender-logos.ts
var WEBHOOK_SENDER_LOGOS = /* @__PURE__ */ new Map([
  ["github", { icon: "simple-icons:github", color: null }],
  ["stripe", { icon: "simple-icons:stripe", color: "#635BFF" }],
  ["linear", { icon: "logos:linear-icon", color: null }],
  ["slack", { icon: "logos:slack-icon", color: null }],
  ["shopify", { icon: "logos:shopify", color: null }],
  ["sentry", { icon: "simple-icons:sentry", color: null }],
  ["gitlab", { icon: "logos:gitlab-icon", color: null }],
  ["standard_webhooks", { icon: "logos:webhooks", color: null }]
]);
var WEBHOOK_SENDER_LOGO_NAMES = [...WEBHOOK_SENDER_LOGOS.values()].map((logo) => logo.icon);

// scripts/vite-icon-collections.ts
var __electron_vite_injected_import_meta_url = "file:///Users/sidhu/solus/scripts/vite-icon-collections.ts";
var require2 = createRequire(__electron_vite_injected_import_meta_url);
var VIRTUAL_ID = "virtual:solus-icons";
var RESOLVED_ID = `\0${VIRTUAL_ID}`;
var LOCAL_ICON_NAMES = Array.from(/* @__PURE__ */ new Set([
  ...APP_LOGO_NAMES,
  ...PROVIDER_LOGO_NAMES,
  ...WEBHOOK_SENDER_LOGO_NAMES
]));
function readCollection(prefix) {
  const path = require2.resolve(`@iconify-json/${prefix}/icons.json`);
  return JSON.parse(readFileSync(path, "utf8"));
}
function buildLocalIconSubset() {
  const collections = /* @__PURE__ */ new Map();
  return LOCAL_ICON_NAMES.map((name) => {
    const [prefix, iconName] = name.split(":");
    let collection = collections.get(prefix);
    if (!collection) {
      collection = readCollection(prefix);
      collections.set(prefix, collection);
    }
    const icon = collection.icons[iconName];
    if (!icon) throw new Error(`Curated Iconify icon is missing: ${name}`);
    return {
      name,
      data: {
        ...icon,
        width: icon.width ?? collection.width,
        height: icon.height ?? collection.height
      }
    };
  });
}
function solusIconSubset() {
  return {
    name: "solus-icon-subset",
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      return `export default ${JSON.stringify(buildLocalIconSubset())}`;
    }
  };
}

// scripts/vite-fs-allow.ts
import { existsSync } from "fs";
import { dirname, join } from "path";
function devServeRoots(projectRoot) {
  const roots = [projectRoot];
  for (let dir = projectRoot; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules");
    if (dir !== projectRoot && existsSync(candidate)) roots.push(candidate);
    if (dirname(dir) === dir) break;
  }
  return roots;
}

// scripts/vite-workspace-preloads.ts
var WORKSPACE_PRELOADS_START = "<!--solus:workspace-preloads-->";
var WORKSPACE_PRELOADS_END = "<!--/solus:workspace-preloads-->";
function workspaceStartupPreloads(roots) {
  let base = "/";
  return {
    name: "solus-workspace-startup-preloads",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        if (!bundle) return html;
        const chunks = Object.values(bundle).flatMap((output) => output.type === "chunk" ? [output] : []);
        const scripts = /* @__PURE__ */ new Set();
        const styles = /* @__PURE__ */ new Set();
        const visit = (fileName) => {
          if (scripts.has(fileName)) return;
          scripts.add(fileName);
          const chunk = bundle[fileName];
          if (chunk?.type !== "chunk") return;
          for (const css of chunk.viteMetadata?.importedCss ?? []) styles.add(css);
          for (const imported of chunk.imports) visit(imported);
        };
        for (const root of roots) {
          const chunk = chunks.find((each) => each.isDynamicEntry && each.moduleIds.some((id) => id.endsWith(root)));
          if (!chunk) throw new Error(`The startup module ${root} is missing from the build`);
          visit(chunk.fileName);
        }
        const isUnlisted = (fileName) => !html.includes(`"${base}${fileName}"`);
        const links = [
          ...[...scripts].filter(isUnlisted).map((fileName) => `<link rel="modulepreload" fetchpriority="low" crossorigin href="${base}${fileName}">`),
          ...[...styles].filter(isUnlisted).map((fileName) => `<link rel="preload" as="style" fetchpriority="low" crossorigin href="${base}${fileName}">`)
        ];
        return html.replace("</head>", `${WORKSPACE_PRELOADS_START}${links.join("")}${WORKSPACE_PRELOADS_END}</head>`);
      }
    }
  };
}
function workspaceStartupChunk(roots) {
  let startup = null;
  return (id, { getModuleIds, getModuleInfo }) => {
    if (!startup) {
      const closure = (from) => {
        const seen = /* @__PURE__ */ new Set();
        const queue = [...from];
        while (queue.length > 0) {
          const next = queue.pop();
          if (seen.has(next)) continue;
          seen.add(next);
          queue.push(...getModuleInfo(next)?.importedIds ?? []);
        }
        return seen;
      };
      const ids = [...getModuleIds()];
      const entryGraph = closure(ids.filter((each) => getModuleInfo(each)?.isEntry));
      const rootIds = roots.map((root) => {
        const match = ids.find((each) => each.endsWith(root));
        if (!match) throw new Error(`The startup module ${root} is missing from the build`);
        return match;
      });
      startup = new Set([...closure(rootIds)].filter((each) => !entryGraph.has(each) && !each.startsWith("\0") && !each.includes("/node_modules/")));
    }
    return startup.has(id) ? "workspace" : null;
  };
}

// packages/workspace-ui/src/lib/boot-splash.ts
var BOOT_SPLASH_ID = "solus-boot-shell";
var BOOT_SPLASH_MARK_SIZE = "5.25rem";
var LOADING_MARK_CLASS = "solus-loading-mark";
var LOADING_ARC_CLASS = "solus-loading-arc";
var LOADING_DRAW_ANIMATION = "solus-boot-draw";
var VIEW_BOX = 1024;
var ARC_RADIUS = 300;
var CAP_CLIP = 32;
function arcOf(start, end) {
  const half = Math.hypot(end.x - start.x, end.y - start.y) / 2;
  const along = { x: (end.x - start.x) / (2 * half), y: (end.y - start.y) / (2 * half) };
  const toCenter = Math.sqrt(ARC_RADIUS ** 2 - half ** 2);
  const center = { x: (start.x + end.x) / 2 - along.y * toCenter, y: (start.y + end.y) / 2 + along.x * toCenter };
  const degreesOf = (p) => Math.atan2(p.y - center.y, p.x - center.x) * 180 / Math.PI;
  const startDeg = degreesOf(start);
  const sweepDeg = ((degreesOf(end) - startDeg) % 360 + 360) % 360;
  return { d: `M${start.x},${start.y} A300,300 0 0 1 ${end.x},${end.y}`, center, startDeg, sweepDeg };
}
var LOADING_ARCS = [
  arcOf({ x: 512, y: 212 }, { x: 812, y: 512 }),
  arcOf({ x: 764, y: 716 }, { x: 416, y: 800 }),
  arcOf({ x: 260, y: 716 }, { x: 212, y: 416 })
];
var percent = (value) => `${(value / VIEW_BOX * 100).toFixed(3)}%`;
function arcClipPolygon(arc) {
  const { center, startDeg, sweepDeg } = arc;
  const at = (deg, radius) => {
    const rad = deg * Math.PI / 180;
    return { x: center.x + radius * Math.cos(rad), y: center.y + radius * Math.sin(rad) };
  };
  const points = [center];
  const capAround = (deg, side) => {
    const end = at(deg, ARC_RADIUS);
    const rad = deg * Math.PI / 180;
    const out = { x: Math.cos(rad), y: Math.sin(rad) };
    const forward = { x: -out.y, y: out.x };
    for (let step = 0; step <= 12; step++) {
      const turn = step / 12 * Math.PI;
      const inward = side === -1 ? -Math.cos(turn) : Math.cos(turn);
      points.push({
        x: end.x + CAP_CLIP * (inward * out.x + side * Math.sin(turn) * forward.x),
        y: end.y + CAP_CLIP * (inward * out.y + side * Math.sin(turn) * forward.y)
      });
    }
  };
  capAround(startDeg, -1);
  const outer = ARC_RADIUS + 2 * CAP_CLIP;
  const steps = Math.ceil(sweepDeg / 8);
  for (let step = 0; step <= steps; step++) points.push(at(startDeg + sweepDeg * step / steps, outer));
  capAround(startDeg + sweepDeg, 1);
  return `polygon(${points.map((p) => `${percent(p.x)} ${percent(p.y)}`).join(",")})`;
}
var ARC_STROKE = 'fill="none" stroke="#D97757" stroke-width="60" stroke-linecap="round"';
var LOADING_MARK = `<span class="${LOADING_MARK_CLASS}" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><circle cx="512" cy="512" r="180" fill="#B45A3C" /></svg>` + LOADING_ARCS.map((arc) => `<span><span class="${LOADING_ARC_CLASS}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path ${ARC_STROKE} d="${arc.d}" /></svg></span></span>`).join("") + "</span>";
function drawKeyframes(name, sweepDeg) {
  const empty = `rotate(${(-sweepDeg).toFixed(3)}deg)`;
  const erased = `rotate(${(sweepDeg * 0.99).toFixed(3)}deg)`;
  return `@keyframes ${name}{0%{transform:${empty};opacity:0}1%{opacity:1}22%{transform:rotate(0deg)}62%{transform:rotate(0deg);opacity:1}84%{transform:${erased};opacity:1}85%,100%{transform:${erased};opacity:0}}`;
}
var mark = `.${LOADING_MARK_CLASS}`;
var arcSlot = (index) => `${mark}>span:nth-of-type(${index + 1})`;
var BOOT_SPLASH_STYLE = `#${BOOT_SPLASH_ID}{position:fixed;inset:0;display:grid;place-items:center;background:#21201d;z-index:2147483647}html.light #${BOOT_SPLASH_ID}{background:#fbfaf6}#${BOOT_SPLASH_ID} ${mark}{width:${BOOT_SPLASH_MARK_SIZE};height:${BOOT_SPLASH_MARK_SIZE}}${mark}{display:block;position:relative;opacity:.95}${mark} span,${mark}>svg{position:absolute;inset:0;display:block}${mark} svg{width:100%;height:100%}` + LOADING_ARCS.map((arc, index) => `${arcSlot(index)}{clip-path:${arcClipPolygon(arc)}}${arcSlot(index)}>span{transform-origin:${percent(arc.center.x)} ${percent(arc.center.y)}}`).join("") + "@media (prefers-reduced-motion:no-preference){" + LOADING_ARCS.map((_arc, index) => `${arcSlot(index)}>span{animation:${LOADING_DRAW_ANIMATION}-${index + 1} 2.4s ease-in-out ${index * 0.25}s infinite both}`).join("") + "}" + LOADING_ARCS.map((arc, index) => drawKeyframes(`${LOADING_DRAW_ANIMATION}-${index + 1}`, arc.sweepDeg)).join("");
var BOOT_SPLASH_MARKUP = `<div id="${BOOT_SPLASH_ID}">${LOADING_MARK}</div>`;

// scripts/vite-boot-splash.ts
var ROOT_ELEMENT = '<div id="root"></div>';
function bootSplash() {
  return {
    name: "solus-boot-splash",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        if (!html.includes(ROOT_ELEMENT)) throw new Error(`index.html has no empty ${ROOT_ELEMENT} for the boot splash`);
        return html.replace("</head>", `<style>${BOOT_SPLASH_STYLE}</style></head>`).replace(ROOT_ELEMENT, `<div id="root">${BOOT_SPLASH_MARKUP}</div>`);
      }
    }
  };
}

// electron.vite.config.ts
var __electron_vite_injected_dirname = "/Users/sidhu/solus";
var __electron_vite_injected_import_meta_url2 = "file:///Users/sidhu/solus/electron.vite.config.ts";
var require3 = createRequire2(__electron_vite_injected_import_meta_url2);
var geistFontsDir = resolve(dirname2(require3.resolve("geist/font/sans")), "fonts");
var isTestBuild = process.env.BUILD_TARGET === "test";
var testMainAliases = isTestBuild ? [
  { find: /^\.\/execution\/agents\/backend-registry$/, replacement: resolve(__electron_vite_injected_dirname, "tests/e2e/mock/backend-registry.ts") },
  { find: /^\.\.\/\.\.\/skills\/skills-provider$/, replacement: resolve(__electron_vite_injected_dirname, "tests/e2e/mock/skills-provider.ts") }
] : [];
var electron_vite_config_default = defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const oauthDefines = {
    "process.env.SOLUS_GOOGLE_CLIENT_ID": JSON.stringify(env.SOLUS_GOOGLE_CLIENT_ID ?? ""),
    "process.env.SOLUS_GOOGLE_CLIENT_SECRET": JSON.stringify(env.SOLUS_GOOGLE_CLIENT_SECRET ?? ""),
    "process.env.SOLUS_GOOGLE_WORKSPACE_CLIENT_ID": JSON.stringify(env.SOLUS_GOOGLE_WORKSPACE_CLIENT_ID ?? ""),
    "process.env.SOLUS_GOOGLE_WORKSPACE_CLIENT_SECRET": JSON.stringify(env.SOLUS_GOOGLE_WORKSPACE_CLIENT_SECRET ?? ""),
    "process.env.SOLUS_GITHUB_CLIENT_ID": JSON.stringify(env.SOLUS_GITHUB_CLIENT_ID ?? ""),
    "process.env.SOLUS_ATLASSIAN_CLIENT_ID": JSON.stringify(env.SOLUS_ATLASSIAN_CLIENT_ID ?? ""),
    "process.env.SOLUS_ATLASSIAN_CLIENT_SECRET": JSON.stringify(env.SOLUS_ATLASSIAN_CLIENT_SECRET ?? ""),
    "process.env.SOLUS_POSTHOG_KEY": JSON.stringify(env.VITE_POSTHOG_KEY ?? "")
  };
  return {
    main: {
      define: oauthDefines,
      plugins: [
        {
          name: "solus-copy-db-migrations",
          closeBundle() {
            cpSync(resolve(__electron_vite_injected_dirname, "packages/server/drizzle"), resolve(__electron_vite_injected_dirname, "dist/main/drizzle"), { recursive: true });
          }
        }
      ],
      resolve: {
        alias: [
          ...testMainAliases,
          { find: "@solus/contracts", replacement: resolve(__electron_vite_injected_dirname, "packages/contracts/src") },
          { find: "@solus/server", replacement: resolve(__electron_vite_injected_dirname, "packages/server/src") },
          { find: "@solus/desktop-main", replacement: resolve(__electron_vite_injected_dirname, "apps/desktop/src/main") },
          { find: "@solus/workspace-ui", replacement: resolve(__electron_vite_injected_dirname, "packages/workspace-ui/src") }
        ]
      },
      server: {
        watch: {
          ignored: ["**/apps/client/**", "**/tests/**"]
        }
      },
      build: {
        outDir: "dist/main",
        rollupOptions: {
          input: {
            boot: resolve(__electron_vite_injected_dirname, "apps/desktop/src/main/boot.ts"),
            index: resolve(__electron_vite_injected_dirname, "apps/desktop/src/main/index.ts"),
            ...command === "build" && {
              standalone: resolve(__electron_vite_injected_dirname, "apps/standalone-server/src/index.ts"),
              cli: resolve(__electron_vite_injected_dirname, "apps/cli/src/index.ts")
            }
          },
          external: [
            "electron",
            /\.node$/,
            "@ff-labs/fff-node",
            "@anthropic-ai/claude-agent-sdk",
            "electron-updater",
            "@homebridge/dbus-native",
            "playwright-core",
            // The vault's 1Password client loads its WebAssembly core from its own folder (docs/plans/password-vault.md §5).
            "@1password/sdk",
            "@1password/sdk-core"
          ]
        }
      }
    },
    preload: {
      server: {
        watch: {
          ignored: ["**/apps/client/**", "**/tests/**"]
        }
      },
      build: {
        outDir: "dist/preload",
        rollupOptions: {
          input: {
            index: resolve(__electron_vite_injected_dirname, "apps/desktop/src/preload/index.ts")
          },
          external: [
            "electron",
            /\.node$/
          ]
        }
      }
    },
    renderer: {
      root: resolve(__electron_vite_injected_dirname, "apps/desktop/src/renderer"),
      resolve: {
        alias: {
          "@solus/client-core": resolve(__electron_vite_injected_dirname, "packages/client-core/src"),
          "@solus/workspace-ui": resolve(__electron_vite_injected_dirname, "packages/workspace-ui/src"),
          "@solus/contracts": resolve(__electron_vite_injected_dirname, "packages/contracts/src"),
          "@solus/document-model": resolve(__electron_vite_injected_dirname, "packages/document-model/src"),
          "@geist-fonts": geistFontsDir
        },
        dedupe: ["prosemirror-model", "prosemirror-view"]
      },
      server: {
        watch: {
          ignored: ["**/apps/site/**", "**/apps/client/**", "**/tests/**"]
        },
        warmup: {
          clientFiles: [
            resolve(__electron_vite_injected_dirname, "apps/desktop/src/renderer/main.ts"),
            resolve(__electron_vite_injected_dirname, "apps/desktop/src/renderer/App.svelte"),
            resolve(__electron_vite_injected_dirname, "packages/workspace-ui/src/components/layout/WorkspaceLayout.svelte"),
            resolve(__electron_vite_injected_dirname, "packages/workspace-ui/src/components/conversation/ConversationView.svelte")
          ]
        },
        fs: {
          allow: devServeRoots(__electron_vite_injected_dirname)
        }
      },
      worker: {
        format: "es"
      },
      plugins: [
        solusIconSubset(),
        svelte(),
        tailwindcss(),
        workspaceStartupPreloads(["/apps/desktop/src/renderer/App.svelte", "/packages/workspace-ui/src/components/layout/WorkspaceLayout.svelte"]),
        bootSplash()
      ],
      build: {
        outDir: resolve(__electron_vite_injected_dirname, "dist/renderer"),
        modulePreload: {
          resolveDependencies: (_filename, dependencies, context) => context.hostType === "js" ? [] : dependencies
        },
        chunkSizeWarningLimit: 13e3,
        reportCompressedSize: false,
        rollupOptions: {
          input: {
            index: resolve(__electron_vite_injected_dirname, "apps/desktop/src/renderer/index.html")
          },
          output: {
            manualChunks: workspaceStartupChunk([
              "/apps/desktop/src/renderer/App.svelte",
              "/packages/workspace-ui/src/components/layout/WorkspaceLayout.svelte"
            ]),
            onlyExplicitManualChunks: true
          }
        }
      }
    }
  };
});
export {
  electron_vite_config_default as default
};
