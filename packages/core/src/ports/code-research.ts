import type { CodeFindingInit, TriageResult } from '../contracts'

/** 原文と meta は渡さない */
export interface CodeResearchContext {
  runId: string
  /** Intake の結果。Redactor を通した原文から作ったもの */
  triage: TriageResult
  signal?: AbortSignal
}

/** 依頼に関係する既存コードの分岐と経緯を調べて返す。実装は利用側が注入する */
export interface CodeResearchPort {
  research(ctx: CodeResearchContext): Promise<CodeFindingInit[]>
}
