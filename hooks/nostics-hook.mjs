#!/usr/bin/env node
// Agent hook for nostics. Works with Claude Code, Codex, fx, and Gemini CLI.
// Usage: nostics-hook prompt | nostics-hook stop
//        nostics-hook gemini-prompt (BeforeAgent) | nostics-hook gemini-stop (AfterAgent)

import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  missingCollector,
  projectDirFrom,
  reason,
  stopReason,
  takeDiagnostic,
} from './nostics-core.mjs'

let input = {}
try {
  input = JSON.parse(readFileSync(0, 'utf8'))
} catch {}

const cwd = resolve(input.cwd || process.cwd())
const projectDir = projectDirFrom(cwd, process.env.CLAUDE_PROJECT_DIR || undefined)

// each hook run is a new process: keep the forced continuation count in a temp file
const counterFile = counterPath()

const command = process.argv[2]
if (command === 'stop') stop()
else if (command === 'prompt') prompt()
else if (command === 'gemini-stop') geminiStop()
else if (command === 'gemini-prompt') geminiPrompt()
else {
  process.stderr.write(
    `nostics-hook: unknown command "${command}". Use "prompt", "stop", "gemini-prompt", or "gemini-stop".\n`,
  )
  process.exit(1)
}

function stop() {
  const text = nextStopReason()
  if (text) output({ decision: 'block', reason: text })
}

function prompt() {
  resetForced()
  // hand over a diagnostic that already happened, before the agent starts
  const diagnostic = takeDiagnostic(projectDir)
  if (diagnostic) {
    output({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: reason(diagnostic, 'before you started'),
      },
    })
    return
  }

  const missing = missingCollector(cwd, projectDir)
  if (!missing) return

  output({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: missing,
    },
  })
}

function geminiStop() {
  const text = nextStopReason()
  if (text) output({ decision: 'deny', reason: text })
}

function geminiPrompt() {
  // Gemini reruns BeforeAgent after an AfterAgent denial: keep the count (AfterAgent resets it
  // with stop_hook_active) and do not hand over a diagnostic outside of it
  if (readForced() > 0) return
  // hand over a diagnostic that already happened, before the agent starts
  const diagnostic = takeDiagnostic(projectDir)
  if (diagnostic) {
    output({
      hookSpecificOutput: {
        hookEventName: 'BeforeAgent',
        additionalContext: reason(diagnostic, 'before you started'),
      },
    })
    return
  }

  const missing = missingCollector(cwd, projectDir)
  if (!missing) return

  output({
    hookSpecificOutput: {
      hookEventName: 'BeforeAgent',
      additionalContext: missing,
    },
  })
}

function counterPath() {
  // other users can plant symlinks in a shared temp dir: only use a dir that only we can write to
  const uid = process.getuid?.()
  const dir = join(tmpdir(), `nostics-hook-${uid ?? 'user'}`)
  try {
    mkdirSync(dir, { mode: 0o700 })
  } catch {}
  try {
    const stat = lstatSync(dir)
    if (!stat.isDirectory()) return
    if (uid !== undefined && (stat.uid !== uid || stat.mode & 0o077)) return
  } catch {
    return
  }
  const name = createHash('sha256')
    .update(input.session_id || projectDir)
    .digest('hex')
    .slice(0, 16)
  return join(dir, name)
}

function nextStopReason() {
  // without a safe counter, the continuation cap cannot work: let the agent stop
  if (!counterFile) return
  // a stop that no hook forced starts a new count
  if (input.stop_hook_active === false) resetForced()
  const forced = readForced()
  const text = stopReason(projectDir, forced)
  if (text) writeForced(forced + 1)
  else resetForced()
  return text
}

function readForced() {
  if (!counterFile) return 0
  try {
    return Number(readFileSync(counterFile, 'utf8')) || 0
  } catch {
    return 0
  }
}

function writeForced(count) {
  // exclusive create plus rename never follows a symlink at either path
  const tmp = `${counterFile}.${process.pid}`
  try {
    rmSync(tmp, { force: true })
    writeFileSync(tmp, String(count), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, counterFile)
  } catch {
    rmSync(tmp, { force: true })
  }
}

function resetForced() {
  if (counterFile) rmSync(counterFile, { force: true })
}

function output(json) {
  process.stdout.write(`${JSON.stringify(json)}\n`)
}
