#!/usr/bin/env node
// Agent hook for nostics. Works with Claude Code, Codex, fx, and Gemini CLI.
// Usage: nostics-hook prompt | nostics-hook stop
//        nostics-hook gemini-prompt (BeforeAgent) | nostics-hook gemini-stop (AfterAgent)

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { missingCollector, projectDirFrom, reason, takeDiagnostic } from './nostics-core.mjs'

let input = {}
try {
  input = JSON.parse(readFileSync(0, 'utf8'))
} catch {}

const cwd = resolve(input.cwd || process.cwd())
const projectDir = projectDirFrom(cwd, process.env.CLAUDE_PROJECT_DIR || undefined)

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
  // already forced to continue once: let the agent stop (Codex has no loop cap)
  if (input.stop_hook_active) return

  const diagnostic = takeDiagnostic(projectDir)
  if (!diagnostic) return

  output({ decision: 'block', reason: reason(diagnostic, 'while you worked') })
}

function prompt() {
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
  // already forced to continue once: let the agent stop
  if (input.stop_hook_active) return

  const diagnostic = takeDiagnostic(projectDir)
  if (!diagnostic) return

  output({ decision: 'deny', reason: reason(diagnostic, 'while you worked') })
}

function geminiPrompt() {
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

function output(json) {
  process.stdout.write(`${JSON.stringify(json)}\n`)
}
