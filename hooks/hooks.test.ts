import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'

const HOOKS_DIR = import.meta.dirname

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
  projectDir = mkdtempSync(join(tmpdir(), 'nostics-hooks-'))
})

describe('consume-diagnostic', () => {
  function runStop(input: object = {}) {
    return spawnSync('node', [join(HOOKS_DIR, 'consume-diagnostic.mjs')], {
      input: JSON.stringify(input),
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
      encoding: 'utf8',
    })
  }
  const readLog = () => readFileSync(join(projectDir, '.nostics.log'), 'utf8')

  it('reports the first diagnostic and removes its duplicates', () => {
    const a = logLine('MONEY_W001', 'Unknown currency "EURO"')
    writeFileSync(
      join(projectDir, '.nostics.log'),
      `${a}\n${a}\n${logLine('MONEY_W001', 'Unknown currency "EURO"', 12)}\n`,
    )

    const res = runStop()

    expect(JSON.parse(res.stdout)).toMatchObject({ decision: 'block' })
    expect(JSON.parse(res.stdout).reason).toContain('Unknown currency \\"EURO\\"')
    expect(readLog()).toBe('')
  })

  it('keeps other diagnostics for the next stop', () => {
    const a = logLine('MONEY_W001', 'Unknown currency "EURO"')
    const b = logLine('MONEY_W001', 'Unknown currency "XYZ"')
    const c = logLine('MONEY_E002', 'Negative amount')
    writeFileSync(join(projectDir, '.nostics.log'), `${a}\n${b}\n${a}\n${c}\n`)

    runStop()

    expect(readLog()).toBe(`${b}\n${c}\n`)
  })

  it('lets Claude stop when the log is empty', () => {
    writeFileSync(join(projectDir, '.nostics.log'), '')

    const res = runStop()

    expect(res.status).toBe(0)
    expect(res.stdout).toBe('')
  })
})

describe('check-vite-plugin', () => {
  function runPrompt(cwd: string) {
    return spawnSync(join(HOOKS_DIR, 'check-vite-plugin.sh'), {
      cwd,
      input: JSON.stringify({ prompt: 'hi', cwd }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
      encoding: 'utf8',
    })
  }

  it('asks to add the collector when the vite config misses it, from a subfolder', () => {
    writeFileSync(join(projectDir, 'vite.config.ts'), 'export default {}\n')
    const sub = join(projectDir, 'src')
    mkdirSync(sub)

    const res = runPrompt(sub)

    expect(JSON.parse(res.stdout).hookSpecificOutput.additionalContext).toContain(
      'nosticsCollector',
    )
  })

  it('does nothing when the collector is configured', () => {
    writeFileSync(
      join(projectDir, 'vite.config.ts'),
      'import { nosticsCollector } from "@nostics/unplugin/dev-server-collector"\n',
    )

    expect(runPrompt(projectDir).stdout).toBe('')
  })

  it('does nothing without a vite config', () => {
    expect(runPrompt(projectDir).stdout).toBe('')
  })
})
