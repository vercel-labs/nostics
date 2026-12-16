#!/usr/bin/env node

import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const projectDir = process.env.CLAUDE_PROJECT_DIR || '.'
const logFile = join(projectDir, '.nostics.log')
const debugEnabled = !!process.env.DEBUG
const debugLog = join(projectDir, '.nostics-hook-debug.log')

function debug(msg) {
  if (!debugEnabled) return
  const ts = new Date().toLocaleTimeString('en-GB')
  writeFileSync(debugLog, `[${ts}] ${msg}\n`, { flag: 'a' })
}

// Read stdin for hook input
let input = {}
try {
  const stdin = readFileSync(0, 'utf-8')
  input = JSON.parse(stdin)
} catch {}

debug(`Hook fired. stop_hook_active=${input.stop_hook_active}`)

// Prevent infinite loops: if already in forced-continuation, let Claude stop
if (input.stop_hook_active) {
  debug('stop_hook_active=true, allowing stop.')
  process.exit(0)
}

// No log file or empty: nothing to do
try {
  const stat = statSync(logFile)
  if (stat.size === 0) {
    debug('Log file empty, allowing stop.')
    process.exit(0)
  }
} catch {
  debug('No log file, allowing stop.')
  process.exit(0)
}

const content = readFileSync(logFile, 'utf-8')
const lines = content.split('\n').filter(Boolean)

if (lines.length === 0) {
  debug('No diagnostic lines, allowing stop.')
  process.exit(0)
}

const firstLine = lines[0]
debug(`First line: ${firstLine}`)

// same code and message = same problem, even if the stack moved after an edit
function dedupeKey(line) {
  try {
    const d = JSON.parse(line)
    if (d.name) return `${d.name}\n${d.why}`
  } catch {}
  return line
}

const dropKey = dedupeKey(firstLine)
const remaining = lines.slice(1).filter((line) => dedupeKey(line) !== dropKey)

debug(
  `Consumed 1, removed ${lines.length - 1 - remaining.length} duplicate(s), remaining: ${remaining.length}`,
)
writeFileSync(logFile, remaining.length ? `${remaining.join('\n')}\n` : '')

// Block stop and pass the diagnostic as reason
const output = JSON.stringify({
  decision: 'block',
  reason: `A runtime diagnostic was emitted by the application:\n${firstLine}\nPlease investigate and address this diagnostic. Check the source code related to this error code and fix the root cause.`,
})

debug(`Output: ${output}`)
process.stdout.write(`${output}\n`)
// Block the stop and let Claude continue running
process.exit(2)
