// OpenCode v2 plugin for nostics. Loaded through the `./server` export of the
// nostics package, or from a local `.opencode/plugins/nostics` directory.
import {
  missingCollector,
  projectDirFrom,
  reason,
  stopReason,
  takeDiagnostic,
} from '../nostics-core.mjs'

export default {
  id: 'nostics',
  async setup(ctx) {
    const directory = ctx.location.project?.canonical || ctx.location.directory
    const projectDir = projectDirFrom(directory)
    let askedForCollector = false
    let forced = 0

    // before a prompt is admitted: hand over a diagnostic that already happened
    await ctx.session.hook('prompt', (event) => {
      if (!event.prompt?.text) return
      forced = 0

      const diagnostic = takeDiagnostic(projectDir)
      if (diagnostic) {
        event.prompt.text += `\n\n${reason(diagnostic, 'before you started')}`
        return
      }

      if (askedForCollector) return
      const missing = missingCollector(directory, projectDir)
      if (!missing) return

      askedForCollector = true
      event.prompt.text += `\n\n${missing}`
    })

    // before the session goes idle: continue with the next diagnostic, up to the cap
    await ctx.session.hook('experimental.idle', async (event) => {
      const text = stopReason(projectDir, forced)
      if (!text) return
      forced++

      await ctx.session.synthetic({ sessionID: event.sessionID, text })
    })
  },
}
