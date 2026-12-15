import {
  formatSpecJson,
  formatSpecMarkdown,
  type Spec,
  type SpecExportContext,
  type SpecExporter,
} from '@wasao/kuroko'

export interface StdoutExporterOptions {
  format?: 'markdown' | 'json'
  language?: 'ja' | 'en'
  write?: (chunk: string) => void
}

export function createStdoutExporter(options: StdoutExporterOptions = {}): SpecExporter {
  const format = options.format ?? 'markdown'
  const write = options.write ?? ((chunk: string) => process.stdout.write(chunk))
  return {
    async export(spec: Spec, ctx: SpecExportContext) {
      write(
        format === 'json'
          ? `${formatSpecJson(spec)}\n`
          : formatSpecMarkdown(spec, options.language ? { language: options.language } : {}),
      )
      return { refs: [`stdout:${ctx.runId}:${spec.specId}@${spec.version}`] }
    },
  }
}
