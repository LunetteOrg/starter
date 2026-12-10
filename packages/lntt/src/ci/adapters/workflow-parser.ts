// @actions/workflow-parser, loadable by plain Node. The package imports its JSON
// schemas without `with { type: 'json' }`, which Node's ESM loader refuses; a load
// hook serves those two files as modules exporting the parsed JSON. The version is
// pinned in package.json because the hook names the package's own files.

// biome-ignore lint/style/noRestrictedImports: the load hook runs inside Node's module loader, synchronously, where no Effect service reaches
import { readFileSync } from 'node:fs'
// biome-ignore lint/style/noRestrictedImports: the module loader's hooks have no Effect service
import { registerHooks } from 'node:module'
import type { Workflow } from '../domain/github.ts'

registerHooks({
  load(url, context, nextLoad) {
    if (url.includes('/@actions/workflow-parser/') && url.endsWith('.min.json')) {
      return { format: 'module', source: `export default ${readFileSync(new URL(url), 'utf8')}`, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const parser = await import('@actions/workflow-parser')

// The workflow `text`, named `file` in an error: an Error with every problem the parser found.
export async function parsedWorkflow(file: string, text: string): Promise<Workflow> {
  const parsed = parser.parseWorkflow({ name: file, content: text }, new parser.NoOperationTraceWriter())
  const errors = parsed.context.errors.getErrors()
  if (errors.length > 0 || !parsed.value) {
    throw new Error(`.github/workflows/${file}: ${errors.map((e) => e.message).join('; ') || 'not a workflow'}`)
  }
  return { tree: parsed.value, template: await parser.convertWorkflowTemplate(parsed.context, parsed.value) }
}
