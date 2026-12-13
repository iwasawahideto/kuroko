import type { HumanDecisionInit, HumanGate } from '../contracts'

export interface HumanGateContext {
  runId: string
  signal?: AbortSignal
}

export type HumanGateHandler = (
  gate: HumanGate,
  ctx: HumanGateContext,
) => Promise<HumanDecisionInit>
