import type { UserConfig } from 'tsdown'
import { defineConfig } from 'tsdown'
import ApiSnapshot from 'tsnapi/rolldown'

// annotated so the default export is emittable under isolatedDeclarations
const config: UserConfig = defineConfig({
  entry: {
    index: 'src/index.ts',
    'formatters/ansi': 'src/formatters/ansi.ts',
    'formatters/json': 'src/formatters/json.ts',
    'reporters/dev': 'src/reporters/dev.ts',
    'reporters/node': 'src/reporters/node.ts',
    'reporters/fetch': 'src/reporters/fetch.ts',
  },
  dts: {
    enabled: true,
    // NOTE: cannot use isolatedDeclarations
    // https://github.com/microsoft/TypeScript/issues/58944#issuecomment-4213203205
    generator: 'oxc',
  },
  deps: {
    // virtual module so we can warn if plugin is missing during dev
    neverBundle: ['nostics/reporters/dev'],
    onlyBundle: [],
  },
  target: 'esnext',
  sourcemap: true,
  exports: {
    // OpenCode loads the plugin from the package `./server` export
    customExports: {
      './server': './hooks/opencode/index.js',
    },
  },
  publint: true,
  plugins: [ApiSnapshot()],
})

export default config
