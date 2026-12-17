#!/usr/bin/env node
// Agent hook for nostics. Works with Claude Code, Codex, and fx (Claude hook format).
// Usage: nostics-hook prompt  (UserPromptSubmit) | nostics-hook stop  (Stop)

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const LOG_FILE = '.nostics.log'

let input = {}
try {
  input = JSON.parse(readFileSync(0, 'utf8'))
} catch {}

const cwd = resolve(input.cwd || process.cwd())
// Codex and fx do not set CLAUDE_PROJECT_DIR and can start in a subfolder
const projectDir =
  process.env.CLAUDE_PROJECT_DIR ||
  findUp(cwd, (dir) => has(dir, LOG_FILE) || has(dir, '.git')) ||
  cwd

const command = process.argv[2]
if (command === 'stop') stop()
else if (command === 'prompt') prompt()
else {
  process.stderr.write(`nostics-hook: unknown command "${command}". Use "prompt" or "stop".\n`)
  process.exit(1)
}

function stop() {
  // already forced to continue once: let the agent stop (Codex has no loop cap)
  if (input.stop_hook_active) return

  const diagnostic = takeDiagnostic()
  if (!diagnostic) return

  output({ decision: 'block', reason: reason(diagnostic, 'while you worked') })
}

function prompt() {
  // hand over a diagnostic that already happened, before the agent starts
  const diagnostic = takeDiagnostic()
  if (diagnostic) {
    output({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: reason(diagnostic, 'before you started'),
      },
    })
    return
  }

  // walk up to the project dir: the vite config can be in the cwd or above it
  const configDir = findUp(cwd, (dir) => !!viteConfig(dir), projectDir)
  const config = configDir && viteConfig(configDir)
  if (!config || readFileSync(join(configDir, config), 'utf8').includes('nosticsCollector')) return

  output({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext:
        "IMPORTANT: This project uses Vite but the nostics dev server plugin is NOT configured. Before you do the user's task, add it: install `@nostics/unplugin` as a dev dependency, import `nosticsCollector` from `@nostics/unplugin/dev-server-collector`, and add `nosticsCollector.vite()` to the plugins array of the vite config.",
    },
  })
}

/**
 * Consume the first pending diagnostic, dropping the lines with the same
 * code and message so the same problem is never reported twice.
 */
function takeDiagnostic() {
  const logFile = join(projectDir, LOG_FILE)
  let lines = []
  try {
    lines = readFileSync(logFile, 'utf8').split('\n').filter(Boolean)
  } catch {}
  if (!lines.length) return

  const [first] = lines
  const key = dedupeKey(first)
  const remaining = lines.slice(1).filter((line) => dedupeKey(line) !== key)
  writeFileSync(logFile, remaining.length ? `${remaining.join('\n')}\n` : '')
  return first
}

function reason(diagnostic, when) {
  return `The application emitted a runtime diagnostic ${when}:\n${diagnostic}\nThis is part of your task, even if it looks unrelated or pre-existing. Find the code that triggers this diagnostic code and fix the root cause. Do not remove the call, hide the data, or silence the warning.`
}

// same code and message = same problem, even if the stack moved after an edit
function dedupeKey(line) {
  try {
    const d = JSON.parse(line)
    if (d.name) return `${d.name}\n${d.why}`
  } catch {}
  return line
}

function viteConfig(dir) {
  try {
    return readdirSync(dir).find((f) => /^vite\.config\.[cm]?[jt]s$/.test(f))
  } catch {}
}

function has(dir, name) {
  return existsSync(join(dir, name))
}

function findUp(start, match, stopAt) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (match(dir)) return dir
    if (dir === stopAt || dirname(dir) === dir) return
  }
}

function output(json) {
  process.stdout.write(`${JSON.stringify(json)}\n`)
}
