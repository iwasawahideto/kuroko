import type { FeedbackInput, Spec } from '../contracts'

export interface SpecExportContext {
  runId: string
  feedback: FeedbackInput
}

export interface SpecExporter {
  export(spec: Spec, ctx: SpecExportContext): Promise<{ refs: string[] }>
}
