import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const LOG_FILE = '.nostics.log'

const COLLECTOR_HINT =
  "IMPORTANT: This project uses Vite but the nostics dev server plugin is NOT configured. Before you do the user's task, add it: install `@nostics/unplugin` as a dev dependency, import `nosticsCollector` from `@nostics/unplugin/dev-server-collector`, and add `nosticsCollector.vite()` to the plugins array of the vite config."

/**
 * The project root holds the log. Agents can start in a subfolder, and Codex and
 * fx do not set CLAUDE_PROJECT_DIR, so walk up from the cwd.
 */
export function projectDirFrom(cwd, projectDir) {
  return projectDir || findUp(cwd, (dir) => has(dir, LOG_FILE) || has(dir, '.git')) || cwd
}

/**
 * Consume the first pending diagnostic, dropping the lines with the same code
 * and message so the same problem is never reported twice.
 */
export function takeDiagnostic(projectDir) {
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

export function reason(diagnostic, when) {
  return `The application emitted a runtime diagnostic ${when}:\n${diagnostic}\nThis is part of your task, even if it looks unrelated or pre-existing. Find the code that triggers this diagnostic code and fix the root cause. Do not remove the call, hide the data, or silence the warning.`
}

/**
 * The agent cannot act on diagnostics it never receives: ask it to wire the
 * collector when the project uses Vite without it.
 */
export function missingCollector(cwd, projectDir) {
  // walk up to the project dir: the vite config can be in the cwd or above it
  const configDir = findUp(cwd, (dir) => !!viteConfig(dir), projectDir)
  const config = configDir && viteConfig(configDir)
  if (!config || readFileSync(join(configDir, config), 'utf8').includes('nosticsCollector')) return
  return COLLECTOR_HINT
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
