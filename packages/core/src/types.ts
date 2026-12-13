import type {
  EvalScore,
  FeedbackInputInit,
  HumanDecisionInit,
  RunResult,
  RunSnapshot,
  Spec,
} from './contracts'
import type {
  Clock,
  HumanGateHandler,
  Logger,
  ModelPort,
  Redactor,
  RunStore,
  SpecExporter,
} from './ports'

export type ReqPmConfig = {
  model: ModelPort
  store: RunStore
  onHumanGate?: HumanGateHandler
  exporter?: SpecExporter
  redactor?: Redactor
  logger?: Logger
  clock?: Clock
}

export interface ReqPmAgent {
  start(input: { feedback: FeedbackInputInit }): Promise<RunResult>
  resume(input: { runId: string; gateId: string; decision: HumanDecisionInit }): Promise<RunResult>
  cancel(input: { runId: string; reason?: string }): Promise<RunResult>
  getRun(runId: string): Promise<RunSnapshot>
  score(spec: Spec, input?: FeedbackInputInit): Promise<EvalScore>
  validate(
    spec: unknown,
  ): { ok: true; spec: Spec } | { ok: false; issues: { code: string; message: string }[] }
}
