import type { HumanDecisionInit, HumanGate } from '../contracts'

export interface HumanGateContext {
  runId: string
  signal?: AbortSignal
}

/** 返した決定はその場で記録して反映する（resume() と同じ扱い）。undefined を返すと何も記録せずに保留する */
export type HumanGateHandler = (
  gate: HumanGate,
  ctx: HumanGateContext,
) => Promise<HumanDecisionInit | undefined>
