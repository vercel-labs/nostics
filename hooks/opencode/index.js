// OpenCode v2 plugin for nostics. Loaded through the `./server` export of the
// nostics package, or from a local `.opencode/plugins/nostics` directory.
import { missingCollector, projectDirFrom, reason, takeDiagnostic } from '../nostics-core.mjs'

export default {
  id: 'nostics',
  async setup(ctx) {
    const directory = ctx.location.project?.canonical || ctx.location.directory
    const projectDir = projectDirFrom(directory)
    let askedForCollector = false

    // before a prompt is admitted: hand over a diagnostic that already happened
    await ctx.session.hook('prompt', (event) => {
      if (!event.prompt?.text) return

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

    // before the session goes idle: force one continuation with the next diagnostic
    await ctx.session.hook('experimental.idle', async (event) => {
      const diagnostic = takeDiagnostic(projectDir)
      if (!diagnostic) return

      await ctx.session.synthetic({
        sessionID: event.sessionID,
        text: reason(diagnostic, 'while you worked'),
      })
    })
  },
}
