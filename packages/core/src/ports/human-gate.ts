import type { HumanDecisionInit, HumanGate } from '../contracts'

export interface HumanGateContext {
  runId: string
  signal?: AbortSignal
}

/** 決定を返すとその場で反映する。undefined を返すと決定を保留し、start() は awaiting_human を返す */
export type HumanGateHandler = (
  gate: HumanGate,
  ctx: HumanGateContext,
) => Promise<HumanDecisionInit | undefined>
