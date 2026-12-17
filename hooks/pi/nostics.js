// Pi extension for nostics. Loaded through the `pi.extensions` field of the
// nostics package, or copied to `.pi/extensions/nostics.js`.
import {
  missingCollector,
  projectDirFrom,
  reason,
  stopReason,
  takeDiagnostic,
} from '../nostics-core.mjs'

export default function nostics(pi) {
  let askedForCollector = false
  let forced = 0

  // before a run starts: hand over a diagnostic that already happened
  pi.on('before_agent_start', (_event, ctx) => {
    forced = 0
    const cwd = ctx.cwd || process.cwd()
    const projectDir = projectDirFrom(cwd)
    const diagnostic = takeDiagnostic(projectDir)
    if (diagnostic) {
      return message(reason(diagnostic, 'before you started'))
    }

    if (askedForCollector) return
    const missing = missingCollector(cwd, projectDir)
    if (!missing) return

    askedForCollector = true
    return message(missing)
  })

  // before Pi settles: continue with the next diagnostic, up to the cap
  pi.on('agent_before_settle', (event, ctx) => {
    const text = stopReason(projectDirFrom(ctx.cwd || process.cwd()), forced)
    if (!text) return
    forced++

    return {
      entries: [
        ...event.entries,
        {
          type: 'custom_message',
          customType: 'nostics',
          content: text,
          display: true,
        },
      ],
      continue: true,
    }
  })
}

function message(content) {
  return { message: { customType: 'nostics', content, display: true } }
}
