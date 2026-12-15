import type { CodeFindingInit, TriageResult } from '../contracts'

/** 原文・source・meta は渡さない。triage は Redactor を通した原文から作ったものの複製で、書き換えても run には影響しない */
export interface CodeResearchQuery {
  runId: string
  triage: TriageResult
  signal?: AbortSignal
}

/** KurokoError('model_unavailable' | 'invalid_model_output') で投げると run は failed、それ以外の例外は呼び出し側へ伝わる。調べずに進めるなら [] を返す */
export interface CodeResearchPort {
  research(query: CodeResearchQuery): Promise<CodeFindingInit[]>
}
