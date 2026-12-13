import type { HumanDecisionInit, HumanGate, SpecDraft } from '../contracts'

export interface HumanGateContext {
  runId: string
  /** ゲートを開いた時点の草案（Intake 段階のゲートにはない）。複製なので書き換えても run には影響しない */
  draft?: SpecDraft
  signal?: AbortSignal
}

/** 返した決定はその場で記録して反映する（resume() と同じ扱い）。undefined を返すと何も記録せずに保留する */
export type HumanGateHandler = (
  gate: HumanGate,
  ctx: HumanGateContext,
) => Promise<HumanDecisionInit | undefined>
