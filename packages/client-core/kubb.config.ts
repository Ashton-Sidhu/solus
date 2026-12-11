import { pluginFetch } from '@kubb/plugin-fetch'
import { pluginTs } from '@kubb/plugin-ts'
import { defineConfig } from 'kubb'

function sdk(options: { name: string; document: string; folder: string; client: string }) {
  return defineConfig({
    name: options.folder,
    root: import.meta.dirname,
    input: `../../docs/api/${options.document}`,
    output: { path: `./src/sdk/generated/${options.folder}`, clean: true },
    plugins: [
      pluginTs({ output: { path: 'types.ts' } }),
      pluginFetch({
        output: { path: 'client.ts' },
        importPath: `../../${options.client}`,
        returnType: 'plain',
        sdk: { name: options.name, mode: 'flat' },
      }),
    ],
  })
}

export default [
  sdk({ name: 'SolusApi', document: 'openapi.json', folder: 'solus-api', client: 'throwing-client' }),
  sdk({ name: 'SolusCloudApi', document: 'cloud-openapi.json', folder: 'cloud-api', client: 'result-client' }),
]
