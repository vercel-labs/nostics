import { defineConfig } from 'tsdown'
import ApiSnapshot from 'tsnapi/rolldown'

export default defineConfig({
  entry: {
    'strip-transform': 'src/strip-transform.ts',
    'dev-server-collector': 'src/dev-server-collector.ts',
  },
  dts: {
    enabled: true,
    // NOTE: cannot use isolatedDeclarations
    // https://github.com/microsoft/TypeScript/issues/58944#issuecomment-4213203205
    generator: 'oxc',
  },
  // agent hooks (fx, Codex project hooks, Gemini CLI): one source, shared with the Claude/Codex plugin
  copy: [
    { from: '../../hooks/nostics-hook.mjs', to: 'dist' },
    { from: '../../hooks/nostics-core.mjs', to: 'dist' },
  ],
  target: 'esnext',
  sourcemap: true,
  exports: true,
  publint: true,
  plugins: [ApiSnapshot()],
})
