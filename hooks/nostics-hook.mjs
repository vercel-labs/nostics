#!/usr/bin/env node
// Agent hook for nostics. Works with Claude Code, Codex, fx, and Gemini CLI.
// Usage: nostics-hook prompt | nostics-hook stop
//        nostics-hook gemini-prompt (BeforeAgent) | nostics-hook gemini-stop (AfterAgent)

import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const counterFile = join(
  tmpdir(),
  `nostics-hook-${createHash('sha256')
    .update(input.session_id || projectDir)
    .digest('hex')
    .slice(0, 16)}`,
)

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

function nextStopReason() {
  // a stop that no hook forced starts a new count
  if (input.stop_hook_active === false) resetForced()
  const forced = readForced()
  const text = stopReason(projectDir, forced)
  if (text) writeFileSync(counterFile, String(forced + 1))
  else resetForced()
  return text
}

function readForced() {
  try {
    return Number(readFileSync(counterFile, 'utf8')) || 0
  } catch {
    return 0
  }
}

function resetForced() {
  rmSync(counterFile, { force: true })
}

function output(json) {
  process.stdout.write(`${JSON.stringify(json)}\n`)
}
