// Pi extension for nostics. Loaded through the `pi.extensions` field of the
// nostics package, or copied to `.pi/extensions/nostics.js`.
import { missingCollector, projectDirFrom, reason, takeDiagnostic } from '../nostics-core.mjs'

export default function nostics(pi) {
  let askedForCollector = false

  // before a run starts: hand over a diagnostic that already happened
  pi.on('before_agent_start', (_event, ctx) => {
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

  // before Pi settles: force one continuation with the next diagnostic
  pi.on('agent_before_settle', (event, ctx) => {
    const projectDir = projectDirFrom(ctx.cwd || process.cwd())
    const diagnostic = takeDiagnostic(projectDir)
    if (!diagnostic) return

    return {
      entries: [
        ...event.entries,
        {
          type: 'custom_message',
          customType: 'nostics',
          content: reason(diagnostic, 'while you worked'),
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
