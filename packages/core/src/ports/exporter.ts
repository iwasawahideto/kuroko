import type { FeedbackSource, Spec } from '../contracts'

/** 原文と meta は渡さない */
export interface SpecExportContext {
  runId: string
  source: FeedbackSource
  inputHash?: string
}

export interface SpecExporter {
  export(spec: Spec, ctx: SpecExportContext): Promise<{ refs: string[] }>
}
