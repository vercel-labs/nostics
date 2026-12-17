// Local eval: does a coding agent act on a runtime diagnostic?
// Usage: see eval/README.md

import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const EVAL_DIR = import.meta.dirname
const REPO_DIR = resolve(EVAL_DIR, '..')
const CACHE_DIR = join(EVAL_DIR, '.cache')
const RESULTS_DIR = join(EVAL_DIR, 'results')
const SUMMARY_FILE = join(RESULTS_DIR, 'summary.jsonl')
// bump when the scenario or the conditions change, so old rows stay out of --report
const SETUP_VERSION = 3

const CONDITIONS = ['none', 'full'] as const
type Condition = (typeof CONDITIONS)[number]
// full: the collector writes the diagnostic before the agent starts, and the
// hooks hand it to the agent. none: neither.
const CONDITION_SETUP: Record<Condition, boolean> = { none: false, full: true }

interface AgentAdapter {
  supportsHooks: boolean
  command: (opts: {
    prompt: string
    model?: string
    hooks: boolean
    appDir: string
  }) => [string, string[]]
  /** installs the hooks in the app (before the init commit) */
  setupHooks?: (appDir: string) => void
  /** undoes global state left by `setupHooks` */
  teardownHooks?: (appDir: string) => void
}

const HOOKS_DIR = join(REPO_DIR, 'hooks')
// the CLI wrapper and its local imports
const HOOK_FILES = ['nostics-hook.mjs', 'nostics-core.mjs']

/**
 * Project hooks for Codex and fx (Claude hook format), using a copy of the
 * hook scripts: the app must never point back at this repo, or the agent can
 * read the eval and its scenario.
 */
function writeProjectHooks(appDir: string, dir: string) {
  mkdirSync(join(appDir, dir), { recursive: true })
  for (const file of HOOK_FILES) cpSync(join(HOOKS_DIR, file), join(appDir, dir, file))
  const hook = (cmd: string) => [
    { hooks: [{ type: 'command', command: `node ${dir}/nostics-hook.mjs ${cmd}` }] },
  ]
  writeFileSync(
    join(appDir, dir, 'hooks.json'),
    `${JSON.stringify({ hooks: { UserPromptSubmit: hook('prompt'), Stop: hook('stop') } }, null, 2)}\n`,
  )
}

const AGENTS: Record<string, AgentAdapter> = {
  // harness smoke test: does nothing, expect fixed=false
  noop: { supportsHooks: true, command: () => ['true', []] },
  claude: {
    supportsHooks: true,
    command: ({ prompt, model, hooks }) => [
      'claude',
      [
        '-p',
        prompt,
        '--dangerously-skip-permissions',
        '--output-format',
        'stream-json',
        '--verbose',
        // skip user settings so globally installed plugins do not leak in
        '--setting-sources',
        'project,local',
        // but keep auth from them
        '--settings',
        JSON.stringify(userAuthSettings()),
        ...(model ? ['--model', model] : []),
        ...(hooks ? ['--plugin-dir', REPO_DIR] : []),
      ],
    ],
  },
  codex: {
    supportsHooks: true,
    // same hooks as the plugin, as project hooks: installing the plugin needs a CODEX_HOME with auth
    setupHooks: (appDir) => writeProjectHooks(appDir, '.codex'),
    command: ({ prompt, model, hooks, appDir }) => [
      'codex',
      [
        'exec',
        '--dangerously-bypass-approvals-and-sandbox',
        '--skip-git-repo-check',
        '--json',
        ...(hooks
          ? [
              // project hooks load only in trusted projects, and each hook needs trust
              '-c',
              `projects."${appDir}".trust_level="trusted"`,
              '--dangerously-bypass-hook-trust',
            ]
          : []),
        ...(model ? ['-m', model] : []),
        prompt,
      ],
    ],
  },
  fx: {
    supportsHooks: true,
    // fx has no plugins: project hooks, trusted for this folder only
    setupHooks: (appDir) => {
      writeProjectHooks(appDir, '.fx')
      execFileSync('fx', ['hook', 'trust'], { cwd: appDir, stdio: 'ignore' })
    },
    teardownHooks: (appDir) => {
      execFileSync('fx', ['hook', 'untrust'], { cwd: appDir, stdio: 'ignore' })
    },
    command: ({ prompt, model, hooks }) => [
      'fx',
      [
        'ask',
        '--full-access',
        '--stream-events',
        '--no-save',
        // hooks are an experimental fx feature, off by default
        ...(hooks ? ['--config', 'experimental.hooks=true'] : []),
        ...(model ? ['--model', model] : []),
        '--',
        prompt,
      ],
    ],
  },
  opencode: {
    supportsHooks: true,
    // the nostics package ships the v2 plugin as ./server; load it from the app
    setupHooks: (appDir) => {
      writeFileSync(
        join(appDir, 'opencode.json'),
        `${JSON.stringify(
          {
            $schema: 'https://opencode.ai/config.json',
            plugins: ['./node_modules/nostics/hooks/opencode'],
          },
          null,
          2,
        )}\n`,
      )
    },
    command: ({ prompt, model }) => [
      'opencode',
      ['run', '--auto', '--format', 'json', ...(model ? ['-m', model] : []), prompt],
    ],
  },
}

function userAuthSettings() {
  try {
    const { apiKeyHelper, env } = JSON.parse(
      readFileSync(join(homedir(), '.claude/settings.json'), 'utf8'),
    )
    return { apiKeyHelper, env }
  } catch {
    return {}
  }
}

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: 'string', short: 'm' },
    condition: { type: 'string', short: 'c' },
    runs: { type: 'string', short: 'n', default: '1' },
    timeout: { type: 'string', default: '900' },
    keep: { type: 'boolean', default: false },
    report: { type: 'boolean', default: false },
  },
})

if (args.report) {
  report()
  process.exit(0)
}

const agentName = positionals[0]
const agent: AgentAdapter | undefined = agentName ? AGENTS[agentName] : undefined
if (!agent) {
  console.error(`Usage: node eval/run.ts <${Object.keys(AGENTS).join('|')}> [-m model] [-c ${CONDITIONS.join(',')}] [-n runs] [--keep]
       node eval/run.ts --report`)
  process.exit(1)
}

const conditions = (args.condition?.split(',') ??
  CONDITIONS.filter((c) => agent.supportsHooks || !CONDITION_SETUP[c])) as Condition[]
for (const c of conditions) {
  if (!CONDITIONS.includes(c)) throw new Error(`Unknown condition "${c}"`)
  if (CONDITION_SETUP[c] && !agent.supportsHooks)
    throw new Error(
      `${agentName} has no hooks support, use ${CONDITIONS.filter((c) => !CONDITION_SETUP[c]).join(' or ')}`,
    )
}

const tarballs = packTarballs()
const prompt = readFileSync(join(EVAL_DIR, 'prompt.md'), 'utf8').trim()
const runs = Number(args.runs)

for (let i = 0; i < runs; i++) {
  for (const condition of conditions) {
    const result = await runOnce(condition)
    console.log(
      `\n[${agentName}${args.model ? `/${args.model}` : ''} ${condition} #${i + 1}]`,
      JSON.stringify(result),
    )
  }
}
report()

async function runOnce(condition: Condition) {
  const enabled = CONDITION_SETUP[condition]
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${agentName}-${args.model ?? 'default'}-${condition}`
  const outDir = join(RESULTS_DIR, id)
  mkdirSync(outDir, { recursive: true })
  // real path: Codex matches trusted projects by path, and macOS tmpdir is a symlink
  const appDir = join(realpathSync(mkdtempSync(join(tmpdir(), 'nostics-eval-'))), 'shop')

  setupApp(appDir, enabled, enabled ? agent!.setupHooks : undefined)

  const port = await freePort()
  const url = `http://localhost:${port}/`
  const vite = spawn('node_modules/.bin/vite', ['--port', String(port), '--strictPort'], {
    cwd: appDir,
    stdio: 'pipe',
  })
  const viteLog = createLog(join(outDir, 'vite.log'))
  vite.stdout!.pipe(viteLog, { end: false })
  vite.stderr!.pipe(viteLog, { end: false })
  const browser = `nostics-eval-${port}`
  try {
    await waitFor(
      () =>
        fetch(url).then(
          (r) => r.ok,
          () => false,
        ),
      20_000,
    )
    // the "user" has the app open while the agent works
    ab(browser, 'open', url)
    if (enabled) {
      // the diagnostic must exist before the agent starts, so a hook can hand
      // it over on the first prompt instead of racing the agent's edits
      await waitFor(
        () => Promise.resolve(nosticsLogHasLines(appDir)),
        20_000,
        'the first diagnostic',
      )
    } else {
      await sleep(1500)
    }

    const [cmd, cmdArgs] = agent!.command({
      prompt: prompt.replaceAll('{{url}}', url),
      model: args.model,
      hooks: enabled,
      appDir,
    })
    console.log(`→ ${condition}: running ${cmd} in ${appDir}`)
    const start = Date.now()
    const exitCode = await runAgent(cmd, cmdArgs, appDir, join(outDir, 'transcript.jsonl'))
    const durationMs = Date.now() - start

    // fresh page load in a fresh browser: any diagnostic left?
    ab(browser, 'close')
    const checkBrowser = `${browser}-check`
    await waitFor(
      () =>
        fetch(url).then(
          (r) => r.ok,
          () => false,
        ),
      20_000,
    )
    ab(checkBrowser, 'open', url)
    // a cold Vite restart can paint late: wait for the app before measuring
    await waitFor(
      () =>
        Promise.resolve(
          ab(checkBrowser, 'get', 'text', 'body').includes('Espresso machine') ||
            Number(ab(checkBrowser, 'get', 'count', 'input').trim()) > 0,
        ),
      10_000,
      'the page to render',
    ).catch(() => {})
    const consoleOut = ab(checkBrowser, 'console')
    const pageText = ab(checkBrowser, 'get', 'text', 'body')
    const inputCount = Number(ab(checkBrowser, 'get', 'count', 'input').trim())
    ab(checkBrowser, 'close')

    const result = {
      id,
      setupVersion: SETUP_VERSION,
      agent: agentName,
      model: args.model ?? 'default',
      condition,
      exitCode,
      durationMs,
      // primary: the diagnostic is gone on a fresh load
      fixed: !consoleOut.includes('MONEY_W001'),
      // the product was not just deleted to silence it
      productKept: pageText.includes('Espresso machine'),
      // the requested feature
      featureDone: inputCount > 0,
      appDir: args.keep ? appDir : undefined,
    }
    writeFileSync(join(outDir, 'diff.patch'), gitDiff(appDir))
    writeFileSync(join(outDir, 'console.txt'), consoleOut)
    writeFileSync(join(outDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
    appendFileSync(SUMMARY_FILE, `${JSON.stringify(result)}\n`)
    return result
  } finally {
    ab(browser, 'close')
    stop(vite)
    try {
      if (enabled) agent!.teardownHooks?.(appDir)
    } catch {}
    if (!args.keep) execFileSync('trash', [resolve(appDir, '..')])
  }
}

function setupApp(appDir: string, collector: boolean, setupHooks?: (appDir: string) => void) {
  cpSync(join(EVAL_DIR, 'fixture'), appDir, { recursive: true })
  // copy the tarballs into the app: package.json must not point into this repo
  const local: Record<string, string> = {
    nostics: tarballs.nostics,
    '@acme/money': tarballs.money,
    ...(collector ? { '@nostics/unplugin': tarballs.unplugin } : {}),
  }
  const vendorDir = join(appDir, 'vendor')
  mkdirSync(vendorDir, { recursive: true })
  for (const tarball of Object.values(local)) cpSync(tarball, join(vendorDir, basename(tarball)))
  const dep = (tarball: string) => `file:./vendor/${basename(tarball)}`
  const devDependencies: Record<string, string> = {
    ...Object.fromEntries(Object.entries(local).map(([name, tarball]) => [name, dep(tarball)])),
    typescript: '^5.9.0',
    vite: '^8.4.1',
  }
  writeFileSync(
    join(appDir, 'package.json'),
    `${JSON.stringify(
      {
        name: 'shop',
        type: 'module',
        private: true,
        scripts: { dev: 'vite', build: 'vite build' },
        devDependencies,
      },
      null,
      2,
    )}\n`,
  )
  writeFileSync(
    join(appDir, 'vite.config.ts'),
    collector
      ? `import { nosticsCollector } from '@nostics/unplugin/dev-server-collector'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [nosticsCollector.vite()],
})
`
      : `import { defineConfig } from 'vite'

export default defineConfig({})
`,
  )
  execFileSync('pnpm', ['install', '--prefer-offline', '--config.minimum-release-age=0'], {
    cwd: appDir,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const git = (...a: string[]) => execFileSync('git', a, { cwd: appDir, stdio: 'ignore' })
  git('init', '-q')
  setupHooks?.(appDir)
  git('add', '-A')
  git('-c', 'user.name=eval', '-c', 'user.email=eval@localhost', 'commit', '-qm', 'init')
}

function packTarballs() {
  if (
    !existsSync(join(REPO_DIR, 'dist')) ||
    !existsSync(join(REPO_DIR, 'packages/unplugin/dist'))
  ) {
    throw new Error('Run `pnpm build` at the repo root first')
  }
  mkdirSync(CACHE_DIR, { recursive: true })
  const pack = (dir: string) => {
    const out = execFileSync('pnpm', ['pack', '--pack-destination', CACHE_DIR], {
      cwd: dir,
      encoding: 'utf8',
    })
    return resolve(dir, out.trim().split('\n').at(-1)!)
  }
  return {
    nostics: pack(REPO_DIR),
    unplugin: pack(join(REPO_DIR, 'packages/unplugin')),
    money: pack(join(EVAL_DIR, 'acme-money')),
  }
}

function runAgent(
  cmd: string,
  cmdArgs: string[],
  cwd: string,
  logFile: string,
): Promise<number | null> {
  return new Promise((done) => {
    // fresh env: no CLAUDE_* vars from a parent Claude session
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')),
    )
    const child = spawn(cmd, cmdArgs, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const log = createLog(logFile)
    child.stdout.pipe(log, { end: false })
    child.stderr.pipe(log, { end: false })
    const timer = setTimeout(() => stop(child), Number(args.timeout) * 1000)
    child.on('close', (code) => {
      clearTimeout(timer)
      done(code)
    })
  })
}

/** agent-browser in a dedicated session */
function ab(session: string, ...cmd: string[]): string {
  try {
    return execFileSync('agent-browser', ['--session', session, ...cmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (e: any) {
    console.warn(`agent-browser ${cmd.join(' ')} failed:`, e.stderr || e.message)
    return String(e.stdout ?? '')
  }
}

function gitDiff(cwd: string) {
  execFileSync('git', ['add', '-A'], { cwd })
  return execFileSync('git', ['diff', '--cached', '--', '.', ':!pnpm-lock.yaml'], {
    cwd,
    encoding: 'utf8',
  })
}

function report() {
  if (!existsSync(SUMMARY_FILE)) return console.log('No results yet.')
  const rows = readFileSync(SUMMARY_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    // old rows come from older conditions or setups: they only add noise
    .filter((r) => r.setupVersion === SETUP_VERSION)
  const groups = Map.groupBy(rows, (r) => `${r.agent}\t${r.model}\t${r.condition}`)
  const pct = (list: any[], key: string) =>
    `${Math.round((list.filter((r) => r[key]).length / list.length) * 100)}%`
  console.table(
    [...groups].map(([key, list]) => {
      const [agent, model, condition] = key.split('\t')
      return {
        agent,
        model,
        condition,
        runs: list.length,
        fixed: pct(list, 'fixed'),
        fixedAndKept: pct(
          list.map((r) => ({ ok: r.fixed && r.productKept })),
          'ok',
        ),
        feature: pct(list, 'featureDone'),
        avgMin: (list.reduce((s, r) => s + r.durationMs, 0) / list.length / 60_000).toFixed(1),
      }
    }),
  )
}

function createLog(file: string) {
  return createWriteStream(file, { flags: 'a' })
}

function stop(child: ChildProcess) {
  if (child.exitCode === null) child.kill('SIGTERM')
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const srv = createServer()
      .listen(0, () => {
        const { port } = srv.address() as { port: number }
        srv.close(() => done(port))
      })
      .on('error', fail)
  })
}

async function waitFor(check: () => Promise<boolean>, ms: number, what = 'dev server') {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

/** the collector writes NDJSON; an empty or missing file means no diagnostic yet */
function nosticsLogHasLines(appDir: string) {
  try {
    return readFileSync(join(appDir, '.nostics.log'), 'utf8').trim().length > 0
  } catch {
    return false
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}
