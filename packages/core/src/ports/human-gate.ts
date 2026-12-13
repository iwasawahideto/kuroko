import type { HumanDecisionInit, HumanGate } from '../contracts'

export interface HumanGateContext {
  runId: string
  signal?: AbortSignal
}

/** approve / reject はその場で反映し、それ以外の決定は記録して awaiting_human を返す。undefined を返すと何も記録せずに保留する */
export type HumanGateHandler = (
  gate: HumanGate,
  ctx: HumanGateContext,
) => Promise<HumanDecisionInit | undefined>
