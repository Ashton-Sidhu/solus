import { cpSync } from 'fs'
import { dirname, resolve } from 'path'
import { createRequire } from 'module'
import { defineConfig, loadEnv, type UserConfig } from 'electron-vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import tailwindcss from '@tailwindcss/vite'
import { solusIconSubset } from './scripts/vite-icon-collections'
import { lucideImports } from './scripts/vite-lucide-imports'
import { devServeRoots } from './scripts/vite-fs-allow'
import { watchFolders } from './scripts/vite-watch-folders'
import { workspaceStartupChunk, workspaceStartupPreloads } from './scripts/vite-workspace-preloads'
import { bootSplash } from './scripts/vite-boot-splash'

const require = createRequire(import.meta.url)
const geistFontsDir = resolve(dirname(require.resolve('geist/font/sans')), 'fonts')


const isTestBuild = process.env.BUILD_TARGET === 'test'
const testMainAliases = isTestBuild
  ? [
      { find: /^\.\/execution\/agents\/backend-registry$/, replacement: resolve(__dirname, 'tests/e2e/mock/backend-registry.ts') },
      { find: /^\.\.\/\.\.\/skills\/skills-provider$/, replacement: resolve(__dirname, 'tests/e2e/mock/skills-provider.ts') },
    ]
  : []

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const oauthDefines = {
    'process.env.SOLUS_GOOGLE_CLIENT_ID': JSON.stringify(env.SOLUS_GOOGLE_CLIENT_ID ?? ''),
    'process.env.SOLUS_GOOGLE_CLIENT_SECRET': JSON.stringify(env.SOLUS_GOOGLE_CLIENT_SECRET ?? ''),
    'process.env.SOLUS_GOOGLE_WORKSPACE_CLIENT_ID': JSON.stringify(env.SOLUS_GOOGLE_WORKSPACE_CLIENT_ID ?? ''),
    'process.env.SOLUS_GOOGLE_WORKSPACE_CLIENT_SECRET': JSON.stringify(env.SOLUS_GOOGLE_WORKSPACE_CLIENT_SECRET ?? ''),
    'process.env.SOLUS_GITHUB_CLIENT_ID': JSON.stringify(env.SOLUS_GITHUB_CLIENT_ID ?? ''),
    'process.env.SOLUS_ATLASSIAN_CLIENT_ID': JSON.stringify(env.SOLUS_ATLASSIAN_CLIENT_ID ?? ''),
    'process.env.SOLUS_ATLASSIAN_CLIENT_SECRET': JSON.stringify(env.SOLUS_ATLASSIAN_CLIENT_SECRET ?? ''),
    'process.env.SOLUS_POSTHOG_KEY': JSON.stringify(env.VITE_POSTHOG_KEY ?? '')
  }

  const config: UserConfig = {
  main: {
    define: oauthDefines,
    plugins: [
      {
        name: 'solus-copy-db-migrations',
        closeBundle() {
          cpSync(resolve(__dirname, 'packages/server/drizzle'), resolve(__dirname, 'dist/main/drizzle'), { recursive: true })
        },
      },
    ],
    resolve: {
      alias: [
        ...testMainAliases,
        { find: '@solus/contracts', replacement: resolve(__dirname, 'packages/contracts/src') },
        { find: '@solus/server', replacement: resolve(__dirname, 'packages/server/src') },
        { find: '@solus/desktop-main', replacement: resolve(__dirname, 'apps/desktop/src/main') },
        { find: '@solus/workspace-ui', replacement: resolve(__dirname, 'packages/workspace-ui/src') },
      ]
    },
    server: {
      watch: {
        ignored: ['**/apps/client/**', '**/tests/**']
      }
    },
    build: {
      outDir: 'dist/main',
      rollupOptions: {
        input: {
          boot: resolve(__dirname, 'apps/desktop/src/main/boot.ts'),
          index: resolve(__dirname, 'apps/desktop/src/main/index.ts'),
          ...(command === 'build' && {
            standalone: resolve(__dirname, 'apps/standalone-server/src/index.ts'),
            cli: resolve(__dirname, 'apps/cli/src/index.ts'),
          }),
        },
        external: [
          'electron',
          /\.node$/,
          '@lydell/node-pty',
          '@ff-labs/fff-node',
          '@anthropic-ai/claude-agent-sdk',
          'electron-updater',
          '@homebridge/dbus-native',
          'playwright-core',
          // The vault's 1Password client loads its WebAssembly core from its own folder (docs/plans/password-vault.md §5).
          '@1password/sdk',
          '@1password/sdk-core',
        ]
      }
    }
  },
  preload: {
    server: {
      watch: {
        ignored: ['**/apps/client/**', '**/tests/**']
      }
    },
    build: {
      outDir: 'dist/preload',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'apps/desktop/src/preload/index.ts')
        },
        external: [
          'electron',
          /\.node$/,
        ]
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'apps/desktop/src/renderer'),
    resolve: {
      alias: {
        '@solus/client-core': resolve(__dirname, 'packages/client-core/src'),
        '@solus/workspace-ui': resolve(__dirname, 'packages/workspace-ui/src'),
        '@solus/contracts': resolve(__dirname, 'packages/contracts/src'),
        '@solus/document-model': resolve(__dirname, 'packages/document-model/src'),
        '@geist-fonts': geistFontsDir
      },
      dedupe: ['prosemirror-model', 'prosemirror-view']
    },
    server: {
      watch: {
        ignored: ['**/apps/site/**', '**/apps/client/**', '**/tests/**']
      },
      warmup: {
        clientFiles: [
          resolve(__dirname, 'apps/desktop/src/renderer/main.ts'),
          resolve(__dirname, 'apps/desktop/src/renderer/App.svelte'),
          resolve(__dirname, 'packages/workspace-ui/src/components/layout/WorkspaceLayout.svelte'),
          resolve(__dirname, 'packages/workspace-ui/src/components/conversation/ConversationView.svelte'),
        ],
      },
      fs: {
        allow: devServeRoots(__dirname)
      }
    },
    worker: {
      format: 'es'
    },
    plugins: [
      solusIconSubset(),
      svelte(),
      lucideImports(),
      tailwindcss(),
      workspaceStartupPreloads(['/apps/desktop/src/renderer/App.svelte', '/packages/workspace-ui/src/components/layout/WorkspaceLayout.svelte']),
      bootSplash(),
      watchFolders(['workspace-ui', 'contracts', 'client-core', 'document-model'].map((name) => resolve(__dirname, 'packages', name, 'src')))
    ],
    build: {
      outDir: resolve(__dirname, 'dist/renderer'),
      modulePreload: {
        resolveDependencies: (_filename, dependencies, context) => context.hostType === 'js' ? [] : dependencies,
      },
      chunkSizeWarningLimit: 13000,
      reportCompressedSize: false,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'apps/desktop/src/renderer/index.html')
        },
        output: {
          manualChunks: workspaceStartupChunk([
            '/apps/desktop/src/renderer/App.svelte',
            '/packages/workspace-ui/src/components/layout/WorkspaceLayout.svelte',
          ]),
          onlyExplicitManualChunks: true,
        },
      }
    }
  }
  }
  if (process.env.SOLUS_DESKTOP_BUNDLE === 'renderer') return { renderer: config.renderer }
  if (process.env.SOLUS_DESKTOP_BUNDLE === 'node') return { main: config.main, preload: config.preload }
  return config
})
