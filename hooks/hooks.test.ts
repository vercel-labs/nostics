import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'

const HOOK = join(import.meta.dirname, 'nostics-hook.mjs')

// same shape as lines written by the dev-server collector
function logLine(name: string, why: string, line = 7) {
  return JSON.stringify({
    name,
    why,
    fix: 'Fix it',
    docs: `https://example.com/${name}`,
    stack: `${name}: ${why}\n    at http://localhost:5173/src/main.ts:${line}:41`,
  })
}

let projectDir: string
beforeEach(() => {
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), 'nostics-hooks-')))
  mkdirSync(join(projectDir, '.git'))
})

/**
 * Runs the hook like an agent does. `claude` sets CLAUDE_PROJECT_DIR, Codex and fx only send
 * the cwd on stdin.
 */
function runHook(
  command: string,
  { cwd = projectDir, agent = 'claude', input = {} as object } = {},
) {
  return spawnSync('node', [HOOK, command], {
    cwd,
    input: JSON.stringify({ cwd, ...input }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: agent === 'claude' ? projectDir : '' },
    encoding: 'utf8',
  })
}

describe('stop', () => {
  const logFile = () => join(projectDir, '.nostics.log')
  const readLog = () => readFileSync(logFile(), 'utf8')

  it('forces the agent to continue with the first diagnostic and removes its duplicates', () => {
    const a = logLine('MONEY_W001', 'Unknown currency "EURO"')
    writeFileSync(
      logFile(),
      `${a}\n${a}\n${logLine('MONEY_W001', 'Unknown currency "EURO"', 12)}\n`,
    )

    const res = runHook('stop')

    // exit 0: agents ignore the JSON reason on exit 2
    expect(res.status).toBe(0)
    expect(JSON.parse(res.stdout)).toMatchObject({ decision: 'block' })
    expect(JSON.parse(res.stdout).reason).toContain('Unknown currency \\"EURO\\"')
    expect(readLog()).toBe('')
  })

  it('keeps other diagnostics for the next stop', () => {
    const a = logLine('MONEY_W001', 'Unknown currency "EURO"')
    const b = logLine('MONEY_W001', 'Unknown currency "XYZ"')
    const c = logLine('MONEY_E002', 'Negative amount')
    writeFileSync(logFile(), `${a}\n${b}\n${a}\n${c}\n`)

    runHook('stop')

    expect(readLog()).toBe(`${b}\n${c}\n`)
  })

  it.each(['codex', 'fx'])('finds the log from a subfolder cwd in %s', (agent) => {
    writeFileSync(logFile(), `${logLine('MONEY_W001', 'Unknown')}\n`)
    const sub = join(projectDir, 'src')
    mkdirSync(sub)

    const res = runHook('stop', { cwd: sub, agent })

    expect(JSON.parse(res.stdout).reason).toContain('MONEY_W001')
    expect(readLog()).toBe('')
  })

  it('lets the agent stop after one forced continuation', () => {
    const a = logLine('MONEY_W001', 'Unknown')
    writeFileSync(logFile(), `${a}\n`)

    const res = runHook('stop', { agent: 'codex', input: { stop_hook_active: true } })

    expect(res.status).toBe(0)
    expect(res.stdout).toBe('')
    expect(readLog()).toBe(`${a}\n`)
  })

  it('lets the agent stop when the log is empty or missing', () => {
    expect(runHook('stop').stdout).toBe('')
    writeFileSync(logFile(), '')
    const res = runHook('stop')

    expect(res.status).toBe(0)
    expect(res.stdout).toBe('')
  })
})

describe('prompt', () => {
  it.each(['claude', 'codex'])(
    'asks to add the collector when the vite config misses it, from a subfolder in %s',
    (agent) => {
      writeFileSync(join(projectDir, 'vite.config.ts'), 'export default {}\n')
      const sub = join(projectDir, 'src')
      mkdirSync(sub)

      const res = runHook('prompt', { cwd: sub, agent })

      expect(JSON.parse(res.stdout).hookSpecificOutput.additionalContext).toContain(
        'nosticsCollector',
      )
    },
  )

  it('does nothing when the collector is configured', () => {
    writeFileSync(
      join(projectDir, 'vite.config.ts'),
      'import { nosticsCollector } from "@nostics/unplugin/dev-server-collector"\n',
    )

    expect(runHook('prompt').stdout).toBe('')
  })

  it('does nothing without a vite config', () => {
    expect(runHook('prompt').stdout).toBe('')
  })
})

describe('gemini', () => {
  const logFile = () => join(projectDir, '.nostics.log')

  it('forces a retry with the first diagnostic on AfterAgent', () => {
    writeFileSync(logFile(), `${logLine('MONEY_W001', 'Unknown currency "EURO"')}\n`)

    const res = runHook('gemini-stop')

    expect(res.status).toBe(0)
    expect(JSON.parse(res.stdout)).toMatchObject({ decision: 'deny' })
    expect(JSON.parse(res.stdout).reason).toContain('Unknown currency \\"EURO\\"')
    expect(readFileSync(logFile(), 'utf8')).toBe('')
  })

  it('lets the agent stop after one forced continuation', () => {
    const a = logLine('MONEY_W001', 'Unknown')
    writeFileSync(logFile(), `${a}\n`)

    const res = runHook('gemini-stop', { input: { stop_hook_active: true } })

    expect(res.status).toBe(0)
    expect(res.stdout).toBe('')
    expect(readFileSync(logFile(), 'utf8')).toBe(`${a}\n`)
  })

  it('injects a pending diagnostic in BeforeAgent', () => {
    writeFileSync(logFile(), `${logLine('MONEY_W001', 'Unknown')}\n`)

    const res = runHook('gemini-prompt')

    expect(JSON.parse(res.stdout).hookSpecificOutput).toMatchObject({
      hookEventName: 'BeforeAgent',
    })
    expect(JSON.parse(res.stdout).hookSpecificOutput.additionalContext).toContain('MONEY_W001')
  })

  it('asks to add the collector when the vite config misses it', () => {
    writeFileSync(join(projectDir, 'vite.config.ts'), 'export default {}\n')

    const res = runHook('gemini-prompt')

    expect(JSON.parse(res.stdout).hookSpecificOutput.additionalContext).toContain(
      'nosticsCollector',
    )
  })
})

it('fails on an unknown command', () => {
  expect(runHook('nope').status).toBe(1)
})
