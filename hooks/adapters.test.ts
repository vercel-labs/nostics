import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import opencode from './opencode/index.js'
import pi from './pi/nostics.js'

function logLine(name: string, why: string) {
  return JSON.stringify({ name, why, fix: 'Fix it', stack: `${name}: ${why}` })
}

let projectDir: string
let logFile: string
beforeEach(() => {
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), 'nostics-adapters-')))
  mkdirSync(join(projectDir, '.git'))
  logFile = join(projectDir, '.nostics.log')
})

describe('pi', () => {
  function setup() {
    const handlers: Record<string, (event: any, ctx: any) => any> = {}
    pi({ on: (name: string, handler: (event: any, ctx: any) => any) => (handlers[name] = handler) })
    return handlers
  }

  it('injects a pending diagnostic before the run starts', () => {
    writeFileSync(logFile, `${logLine('MONEY_W001', 'Unknown currency')}\n`)
    const handlers = setup()

    const result = handlers.before_agent_start({}, { cwd: projectDir })

    expect(result.message.content).toContain('MONEY_W001')
    expect(readFileSync(logFile, 'utf8')).toBe('')
  })

  it('continues once with the next diagnostic before Pi settles', () => {
    writeFileSync(logFile, `${logLine('MONEY_W001', 'Unknown currency')}\n`)
    const handlers = setup()

    const result = handlers.agent_before_settle({ entries: [] }, { cwd: projectDir })

    expect(result.continue).toBe(true)
    expect(result.entries[0]).toMatchObject({ type: 'custom_message', customType: 'nostics' })
    expect(result.entries[0].content).toContain('MONEY_W001')
    expect(readFileSync(logFile, 'utf8')).toBe('')
  })

  it('continues up to 5 times, reports the rest, and counts again on a new run', () => {
    const lines = Array.from({ length: 7 }, (_, i) => logLine(`MONEY_W00${i}`, 'Unknown'))
    writeFileSync(logFile, `${lines.join('\n')}\n`)
    const handlers = setup()
    const settle = () => handlers.agent_before_settle({ entries: [] }, { cwd: projectDir })

    const results = Array.from({ length: 7 }, settle)

    expect(results[4].entries[0].content).toContain('MONEY_W004')
    expect(results[5].entries[0].content).toContain('2 more')
    expect(results[6]).toBeUndefined()

    handlers.before_agent_start({}, { cwd: projectDir })
    expect(settle().entries[0].content).toContain('MONEY_W006')
  })

  it('lets Pi settle when the log is empty', () => {
    const handlers = setup()

    expect(handlers.agent_before_settle({ entries: [] }, { cwd: projectDir })).toBeUndefined()
  })
})

describe('opencode', () => {
  async function setup() {
    const hooks: Record<string, (event: any) => any> = {}
    let synthetic: any
    await opencode.setup({
      location: { directory: projectDir, project: { canonical: projectDir } },
      session: {
        hook: async (name: string, handler: (event: any) => any) => (hooks[name] = handler),
        synthetic: async (args: any) => (synthetic = args),
      },
    })
    return { hooks, synthetic: () => synthetic }
  }

  it('appends a pending diagnostic to the prompt', async () => {
    writeFileSync(logFile, `${logLine('MONEY_W001', 'Unknown currency')}\n`)
    const { hooks } = await setup()
    const event = { prompt: { text: 'Add a search input' } }

    hooks.prompt(event)

    expect(event.prompt.text).toContain('Add a search input')
    expect(event.prompt.text).toContain('MONEY_W001')
    expect(readFileSync(logFile, 'utf8')).toBe('')
  })

  it('continues the session once with the next diagnostic when it goes idle', async () => {
    writeFileSync(logFile, `${logLine('MONEY_W001', 'Unknown currency')}\n`)
    const { hooks, synthetic } = await setup()

    await hooks['experimental.idle']({ sessionID: 'session-1' })

    expect(synthetic()).toMatchObject({ sessionID: 'session-1' })
    expect(synthetic().text).toContain('MONEY_W001')
    expect(readFileSync(logFile, 'utf8')).toBe('')
  })
})
